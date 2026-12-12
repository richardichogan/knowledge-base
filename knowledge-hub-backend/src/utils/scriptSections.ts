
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
