
export interface ScriptSectionBlock {
  id?: string;
  type: string;
  props?: { [key: string]: unknown; level?: number; scriptSection?: boolean; scriptDirection?: string };
  content?: unknown;
  children?: ScriptSectionBlock[];
}

export const SCRIPT_KINDS = ['plain', 'presentation', 'demo', 'presentation-demo'] as const;
export type ScriptKind = typeof SCRIPT_KINDS[number];
export const SCRIPT_KIND_LABELS: Record<ScriptKind, string> = {
  plain: 'Plain script', presentation: 'Script + presentation', demo: 'Script + demo', 'presentation-demo': 'Script + presentation + demo',
};

/**
 * Which optional areas a script shows. The kind chosen in Script tools is stored on its section headings; a script
 * that has never had one chosen shows whatever it already uses, so existing scripts lose nothing and new ones start plain.
 */
export function scriptKind(blocks: readonly ScriptSectionBlock[]): ScriptKind {
  const sections = blocks.filter(block => block.type === 'heading' && block.props?.scriptSection);
  for (const section of sections) {
    const chosen = SCRIPT_KINDS.find(kind => kind === section.props?.['scriptKind']);
    if (chosen) return chosen;
  }
  const presentation = sections.some(section => Boolean(section.props?.['scriptVisuals']));
  const demo = sections.some(section => Boolean(section.props?.['scriptDemo']));
  return presentation && demo ? 'presentation-demo' : presentation ? 'presentation' : demo ? 'demo' : 'plain';
}
export function scriptKindShows(kind: ScriptKind): { presentation: boolean; demo: boolean } {
  return { presentation: kind === 'presentation' || kind === 'presentation-demo', demo: kind === 'demo' || kind === 'presentation-demo' };
}

export const SCRIPT_THEMES = ['carbon', 'keynote', 'imagine', 'freeform'] as const;
export type ScriptTheme = typeof SCRIPT_THEMES[number];
export const SCRIPT_THEME_LABELS: Record<ScriptTheme, string> = { carbon: 'Carbon', keynote: 'Keynote', imagine: 'Imagine', freeform: 'Freeform' };

/**
 * The visual theme chosen in Script tools. Like the kind it is stored on the section headings, so it can be chosen
 * before any slides exist and stays with the script when its sections are rewritten. Undefined when none was chosen,
 * which leaves a script with the theme its existing slides were designed in.
 */
export function chosenScriptTheme(blocks: ReadonlyArray<{ type?: string | undefined; props?: Record<string, unknown> | undefined }>): ScriptTheme | undefined {
  for (const block of blocks) {
    if (block.type !== 'heading' || !block.props?.['scriptSection']) continue;
    const chosen = SCRIPT_THEMES.find(theme => theme === block.props?.['scriptTheme']);
    if (chosen) return chosen;
  }
  return undefined;
}

export const DEFAULT_SCRIPT_PACE = 150;
export const MIN_SCRIPT_PACE = 80;
export const MAX_SCRIPT_PACE = 260;
const SECONDS_PER_MINUTE = 60;
const DURATION_SECONDS_DIGITS = 2;

/** Speaking pace in words per minute, set in the Storyboard header and stored on every section heading like the kind. */
export function scriptPace(blocks: ReadonlyArray<{ type?: string | undefined; props?: Record<string, unknown> | undefined }>): number {
  for (const block of blocks) {
    if (block.type !== 'heading' || !block.props?.['scriptSection']) continue;
    const pace = block.props['scriptPace'];
    if (typeof pace === 'number' && Number.isFinite(pace) && pace > 0) return pace;
  }
  return DEFAULT_SCRIPT_PACE;
}

export function validScriptPace(pace: unknown): number {
  if (typeof pace !== 'number' || !Number.isInteger(pace) || pace < MIN_SCRIPT_PACE || pace > MAX_SCRIPT_PACE) {
    throw new Error(`Choose a speaking pace between ${MIN_SCRIPT_PACE} and ${MAX_SCRIPT_PACE} words per minute.`);
  }
  return pace;
}

/** A locked section keeps its approved slides: whole-deck regeneration and theme changes leave it alone. */
export function scriptSectionLocked(section: { props?: Record<string, unknown> | undefined } | undefined): boolean {
  return section?.props?.['scriptLocked'] === true;
}

function inlineWords(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(item => {
    if (typeof item !== 'object' || item === null) return '';
    const { type, text, content: nested } = item as { type?: unknown; text?: unknown; content?: unknown };
    if (type === 'scriptCue') return ' ';
    return typeof text === 'string' ? text : inlineWords(nested);
  }).join('');
}

/** Words spoken in a section: its non-heading body text, without pause and beat cues. */
interface WordBlock { type?: string | undefined; content?: unknown; children?: readonly WordBlock[] | undefined }
export function scriptSectionWordCount(section: WordBlock): number {
  const walk = (blocks: readonly WordBlock[]): number => blocks.reduce((total, block) => total
    + (block.type === 'heading' ? 0 : (inlineWords(block.content).match(/\S+/g) ?? []).length) + walk(block.children ?? []), 0);
  return walk(section.children ?? []);
}

export function scriptSecondsFor(words: number, pace: number): number {
  return Math.round(words / Math.max(pace, 1) * SECONDS_PER_MINUTE);
}

export function formatScriptDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / SECONDS_PER_MINUTE).toString()}:${(whole % SECONDS_PER_MINUTE).toString().padStart(DURATION_SECONDS_DIGITS, '0')}`;
}

/** BlockNote requires an empty root paragraph after a nonempty final card. */
export function splitScriptSectionTail<T extends ScriptSectionBlock>(blocks: T[]): { body: T[]; tail: T[] } {
  const last = blocks.at(-1);
  const trailing = blocks.length > 1 && blocks.some(block => block.type === 'heading')
    && last?.type === 'paragraph' && Array.isArray(last.content) && last.content.length === 0 && !last.children?.length;
  return trailing ? { body: blocks.slice(0, -1), tail: [last] } : { body: blocks, tail: [] };
}

export function splitScriptTitle<T extends ScriptSectionBlock>(blocks: T[]): { title: T[]; body: T[] } {
  const first = blocks[0];
  const standalone = first?.type === 'heading' && first.props?.level === 1 && !first.props.scriptSection
    && !first.children?.length && blocks.slice(1).some(block => block.type === 'heading' && block.props?.scriptSection);
  return standalone ? { title: [first], body: blocks.slice(1) } : { title: [], body: blocks };
}

/** Unwrap only card-owned bodies; ordinary nested lists and headings stay intact. */
export function ungroupScriptSections<T extends ScriptSectionBlock>(blocks: T[]): T[] {
  return blocks.flatMap(block => block.type === 'heading' && block.props?.scriptSection
    ? [{ ...block, children: [] } as T,
      ...ungroupScriptSections((block.children ?? []) as T[])]
    : [block]);
}

function inlineHasText(content: unknown): boolean {
  if (typeof content === 'string') return content.trim() !== '';
  if (!Array.isArray(content)) return false;
  return content.some(item => typeof item === 'object' && item !== null
    && (inlineHasText((item as { text?: unknown }).text) || inlineHasText((item as { content?: unknown }).content)
      || inlineHasText((item as { props?: { originalText?: unknown } }).props?.originalText)));
}

/** Spoken text is any non-heading block with words; headings inside a card are editor-only. */
function hasSpokenText(blocks: readonly ScriptSectionBlock[]): boolean {
  return blocks.some(block => block.type !== 'heading' && inlineHasText(block.content) || hasSpokenText(block.children ?? []));
}

/**
 * Section breaks and title cards with no spoken text cannot carry a slide, because playback anchors each visual to
 * its words. Each one joins the next spoken section as an editor-only heading at the top of that card, so its wording
 * is kept while the card's ID, visuals and spoken text stay intact. A break with no spoken section after it has
 * nothing to introduce and stays where it is; the visual job skips it and names it.
 */
export function mergeEmptyScriptSections<T extends ScriptSectionBlock>(blocks: T[]): T[] {
  const isSection = (block: T): boolean => block.type === 'heading' && block.props?.scriptSection === true;
  if (!blocks.some(block => isSection(block) && hasSpokenText(block.children ?? []))) return blocks;
  if (!blocks.some(block => isSection(block) && !hasSpokenText(block.children ?? []))) return blocks;
  const inner = (section: T): T[] => {
    const heading = inlineHasText(section.content)
      ? [{ ...section, props: { ...section.props, level: 3, scriptSection: false, scriptDirection: '', scriptVisuals: '', scriptDemo: '', scriptKind: '', scriptTheme: '', scriptLocked: false, scriptPace: 0 }, children: [] } as T]
      : [];
    return [...heading, ...((section.children ?? []) as T[])];
  };
  const absorb = (target: T, empties: T[]): T => {
    const props = { ...target.props };
    for (const empty of empties) {
      for (const key of ['scriptKind', 'scriptTheme', 'scriptPace'] as const) if (!props[key] && empty.props?.[key]) props[key] = empty.props[key];
    }
    const directions = [...empties.map(empty => empty.props?.scriptDirection), props.scriptDirection]
      .filter((text): text is string => typeof text === 'string' && text.trim() !== '').map(text => text.trim());
    if (directions.length) props.scriptDirection = directions.join('\n');
    return { ...target, props, children: [...empties.flatMap(inner), ...((target.children ?? []) as T[])] };
  };
  const result: T[] = [];
  let pending: { block: T; at: number }[] = [];
  let merged = false;
  for (const block of blocks) {
    if (!isSection(block)) { result.push(block); continue; }
    if (!hasSpokenText(block.children ?? [])) { pending.push({ block, at: result.length }); continue; }
    if (pending.length) merged = true;
    result.push(pending.length ? absorb(block, pending.map(item => item.block)) : block);
    pending = [];
  }
  if (!merged) return blocks;
  // Trailing breaks have no following section to join, so they go back in their original places.
  for (const { block, at } of pending.reverse()) result.splice(at, 0, block);
  return result;
}

/** Existing heading IDs, rich title spans and body block IDs survive card conversion. */
export function groupScriptSections<T extends ScriptSectionBlock>(blocks: T[], createSection: () => T, options: { markedOnly?: boolean } = {}): T[] {
  const { title, body } = splitScriptTitle(blocks);
  const sections: T[] = [];
  for (const block of body) {
    if (block.type === 'heading' && (!options.markedOnly || block.props?.scriptSection)) {
      sections.push({ ...block, props: { ...block.props, scriptSection: true },
        children: [...(block.children ?? [])] });
    } else {
      let section = sections.at(-1);
      if (!section) {
        section = createSection();
        sections.push(section);
      }
      section.children!.push(block);
    }
  }
  if (!sections.length) sections.push(createSection());
  return [...title, ...sections];
}
