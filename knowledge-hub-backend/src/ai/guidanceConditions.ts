/**
 * Conditioned guidance (docs/specs/athena-context-management.md §4, layer 2). A line of its own such as
 * "[family: podcast]" or "[page: note; persona: brainstorming]" starts a section that is sent only on turns it
 * matches, up to the next header; "[always]" returns to text sent on every turn. The conditions in one header are
 * alternatives, and each takes a comma-separated list:
 * - page: the type of the page in view ("note", "daily reflection" …), never matched when no page is sent;
 * - persona: the selected persona, "general" when none is;
 * - family: a routed capability family; every family matches while routing is undecided;
 * - tools: a tool that is always loaded or in a routed family.
 * Any other bracketed line, such as "[when: key]", stays ordinary text for the code that reads it.
 */

export interface GuidanceTurn {
  /** The type of the page sent with the turn; absent when none is. */
  page?: string | undefined;
  /** The selected persona; absent means general. */
  persona?: string | undefined;
  /** Routed capability families; absent while routing is undecided, which matches every family. */
  families?: ReadonlySet<string> | undefined;
  /** Whether a tool is in focus this turn; absent, a tool matches only while routing is undecided. */
  tools?: ((name: string) => boolean) | undefined;
}

type ConditionKind = 'page' | 'persona' | 'family' | 'tools';
interface Condition { kind: ConditionKind; values: string[] }

const HEADER = /^\[([^[\]]+)\]$/;
const CONDITION = /^(page|persona|family|tools)\s*:\s*(.+)$/i;

/** The header's conditions, [] for "[always]", or undefined when the line is ordinary text. */
function parseHeader(line: string): Condition[] | undefined {
  const header = HEADER.exec(line.trim());
  if (header === null) return undefined;
  const body = header[1]!.trim();
  if (/^always$/i.test(body)) return [];
  const conditions: Condition[] = [];
  for (const part of body.split(';')) {
    const condition = CONDITION.exec(part.trim());
    if (condition === null) return undefined;
    const [, kind, list] = condition;
    const values = list!.split(',').map(value => value.trim().toLowerCase()).filter(value => value !== '');
    if (values.length === 0) return undefined;
    conditions.push({ kind: kind!.toLowerCase() as ConditionKind, values });
  }
  return conditions;
}

function matches(condition: Condition, turn: GuidanceTurn): boolean {
  switch (condition.kind) {
    case 'page': return turn.page !== undefined && condition.values.includes(turn.page.trim().toLowerCase());
    case 'persona': return condition.values.includes((turn.persona ?? 'general').trim().toLowerCase());
    case 'family': return turn.families === undefined || condition.values.some(family => turn.families!.has(family));
    case 'tools': return condition.values.some(name => turn.tools?.(name) ?? turn.families === undefined);
  }
}

const tidy = (text: string): string => text.replace(/\n(?:[ \t]*\n){2,}/g, '\n\n').trim();

/** One conditioned section and whether this turn's selection kept it, for the turn trace. */
export interface GuidanceSectionChoice {
  /** The header's conditions as written, e.g. "family: podcast; page: note". */
  when: string;
  kept: boolean;
  /** The section's opening words, so the section can be recognised in its settings entry. */
  preview: string;
}

const PREVIEW_CHARS = 100;
const preview = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS - 1)}…` : flat;
};

export interface SelectedGuidance {
  text: string;
  /** Each conditioned section kept for the turn, for measurement as situational guidance. */
  conditioned: string[];
  /** Conditioned sections left out. */
  dropped: number;
  /** Every non-empty conditioned section with the selection's choice; empty without a turn. */
  sections: GuidanceSectionChoice[];
}

/**
 * The text to send on this turn: header lines removed, unmatched sections left out. Text without a header is returned
 * unchanged. Without a turn every section is kept, which is how the prompt is built when selection is off.
 */
export function selectGuidance(text: string, turn?: GuidanceTurn): SelectedGuidance {
  const lines = text.split('\n');
  const headers = lines.map(parseHeader);
  if (headers.every(header => header === undefined)) return { text, conditioned: [], dropped: 0, sections: [] };
  const kept: string[] = [];
  const conditioned: string[] = [];
  const sections: GuidanceSectionChoice[] = [];
  let dropped = 0;
  let conditions: Condition[] = [];
  let when = '';
  let section: string[] = [];
  const close = (): void => {
    const conditional = conditions.length > 0;
    const part = tidy(section.join('\n'));
    if (!conditional || turn === undefined || conditions.some(condition => matches(condition, turn))) {
      kept.push(...section);
      if (conditional && turn !== undefined && part !== '') {
        conditioned.push(part);
        sections.push({ when, kept: true, preview: preview(part) });
      }
    } else if (part !== '') {
      dropped++;
      sections.push({ when, kept: false, preview: preview(part) });
    }
    section = [];
  };
  lines.forEach((line, index) => {
    const header = headers[index];
    if (header === undefined) {
      section.push(line);
      return;
    }
    close();
    conditions = header;
    when = line.trim().slice(1, -1).trim();
  });
  close();
  return { text: tidy(kept.join('\n')), conditioned, dropped, sections };
}

export interface GuidanceEntrySectionChoice extends GuidanceSectionChoice {
  /** The guidance entry (settings id) the section belongs to. */
  entry: string;
}

interface Selection { conditioned: readonly string[]; dropped: number; emptied: ReadonlySet<string>; sections: readonly GuidanceEntrySectionChoice[] }

const selections = new WeakMap<object, Selection>();

/** Entries with their own section grammar: chat-tool-usage's "[tools: …]" sections go with each tool (ToolUsageGuidance). */
const OWN_GRAMMAR = new Set(['chat-tool-usage']);

/**
 * Every guidance entry selected for the turn. Selecting already-selected guidance returns it unchanged, so a builder
 * can select defensively whatever its caller passed.
 */
export function selectChatGuidance<T extends Readonly<Record<string, string | undefined>>>(guidance: T, turn?: GuidanceTurn): T {
  if (selections.has(guidance)) return guidance;
  const selected: Record<string, string | undefined> = {};
  const conditioned: string[] = [];
  const emptied = new Set<string>();
  const sections: GuidanceEntrySectionChoice[] = [];
  let dropped = 0;
  for (const [id, text] of Object.entries(guidance)) {
    if (text === undefined || OWN_GRAMMAR.has(id)) {
      selected[id] = text;
      continue;
    }
    const result = selectGuidance(text, turn);
    selected[id] = result.text;
    conditioned.push(...result.conditioned);
    dropped += result.dropped;
    sections.push(...result.sections.map(section => ({ entry: id, ...section })));
    if (result.text === '' && text.trim() !== '') emptied.add(id);
  }
  selections.set(selected, { conditioned, dropped, emptied, sections });
  return selected as T;
}

/** The conditioned sections kept in selected guidance. */
export function conditionedGuidance(guidance: object): readonly string[] {
  return selections.get(guidance)?.conditioned ?? [];
}

/** The conditioned sections selected guidance kept and left out: counts, and each section with its conditions. */
export function guidanceSelectionRecord(guidance: object): { kept: number; dropped: number; sections: GuidanceEntrySectionChoice[] } {
  const selection = selections.get(guidance);
  return { kept: selection?.conditioned.length ?? 0, dropped: selection?.dropped ?? 0, sections: [...selection?.sections ?? []] };
}

/** Whether an entry had text that this turn's selection left out entirely, so its heading goes too. */
export function selectedAway(guidance: object, id: string): boolean {
  return selections.get(guidance)?.emptied.has(id) === true;
}

const WHEN_HEADER = /^\[when:\s*([\w-]+)\s*\]$/i;

/**
 * Text split at "[when: key]" lines, for wording that depends on state the code knows. Text before the first header
 * is returned under ''. A missing or empty section is absent, so its wording is simply not sent.
 */
export function whenSections(text: string): ReadonlyMap<string, string> {
  const sections = new Map<string, string>();
  let key = '';
  let lines: string[] = [];
  const close = (): void => {
    const body = lines.join('\n').trim();
    if (body !== '') sections.set(key, sections.has(key) ? `${sections.get(key)!}\n${body}` : body);
  };
  for (const line of text.split('\n')) {
    const header = WHEN_HEADER.exec(line.trim());
    if (header === null) {
      lines.push(line);
      continue;
    }
    close();
    key = header[1]!.toLowerCase();
    lines = [];
  }
  close();
  return sections;
}
