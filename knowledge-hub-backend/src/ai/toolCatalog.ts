import type { LlmToolDefinition } from './foundryClient.js';
import { RETRIEVAL_SCOPE_PARAMETERS } from './knowledge/retrievalScope.js';
import { ROUTING_FAMILIES, toolFamily } from './decisionRouting.js';

/** Always loaded: the retrieval readers, which the routing model predicts least reliably. */
const CORE_TOOLS = new Set([
  'search_knowledge_base', 'read_knowledge_record', 'search_library', 'search_past_chats', 'read_past_chat',
]);
/** Readers loaded when their routing family is predicted, and for every family while routing is undecided. */
const FAMILY_ENTRY_TOOLS = [
  'search_diagrams', 'read_diagram', 'get_today_schedule', 'get_podcast_prep', 'list_tasks', 'knowledge_count_tasks',
  'knowledge_list_tasks', 'get_discover_sources', 'get_discover_watchlist_records', 'fetch_web_page', 'read_output',
  'knowledge_list_changes',
];
const CATALOGUE_HEADING = '## Available capability catalogue';
const OTHER_GROUP = 'other';
/** Catalogue groups follow the routing families' fixed order, then the tools no family covers. */
const CATALOGUE_GROUPS: readonly string[] = [...Object.keys(ROUTING_FAMILIES), OTHER_GROUP];
const MAX_TOOLS_PER_LOAD = 8;
export const LOAD_TOOLS = 'load_tools';

/** A tool that is always loaded or in a routed family (every one while routing is undecided). Permission is not checked. */
export function routedTool(name: string, families?: ReadonlySet<string>): boolean {
  if (CORE_TOOLS.has(name) || families === undefined) return true;
  const family = toolFamily(name);
  return family !== undefined && families.has(family);
}

export interface CatalogueView {
  /** Editable direction shown above the entries. */
  guidance?: string;
}

/**
 * Whether a captured system prompt's catalogue lists a tool. Reads the grouped name index and the earlier
 * one-entry-per-line format, so traces recorded before the change still review correctly.
 */
export function catalogueListsTool(system: string, name: string): boolean {
  return system.split('\n').some(line => {
    const entry = line.trim();
    if (entry === name || entry.startsWith(`${name}:`) || entry.startsWith(`${name} [loaded]`)) return true;
    const separator = entry.indexOf(': ');
    return separator > 0 && CATALOGUE_GROUPS.includes(entry.slice(0, separator))
      && entry.slice(separator + ': '.length).split(', ').some(item => item.replace(/ \[loaded\]$/, '') === name);
  });
}

/** A turn-local catalogue of already-permitted capabilities, not generated tags or saved classifications. */
export class ToolCatalog {
  private readonly available: Map<string, LlmToolDefinition>;
  private readonly loaded: Set<string>;
  private readonly lowerNames: Map<string, string>;

  constructor(tools: LlmToolDefinition[]) {
    this.available = new Map(tools.map(tool => [tool.function.name, tool]));
    this.loaded = new Set(tools.filter(tool => CORE_TOOLS.has(tool.function.name)).map(tool => tool.function.name));
    this.lowerNames = new Map(tools.map(tool => [tool.function.name.toLowerCase(), tool.function.name]));
  }

  /** A permitted capability that is loaded, or in a routed family (every one while routing is undecided). */
  inFocus(name: string, families?: ReadonlySet<string>): boolean {
    const permitted = this.lowerNames.get(name.toLowerCase());
    if (permitted === undefined) return false;
    return this.loaded.has(permitted) || routedTool(permitted, families);
  }

  /**
   * Every permitted capability stays listed by name and loadable, grouped by routing family in a fixed order so the
   * catalogue stays cacheable. load_tools supplies the full schema, including the description, for the next round.
   */
  describe(view: CatalogueView = {}): string {
    const groups = new Map(CATALOGUE_GROUPS.map(group => [group, [] as string[]]));
    for (const name of this.available.keys()) {
      groups.get(toolFamily(name) ?? OTHER_GROUP)?.push(this.loaded.has(name) ? `${name} [loaded]` : name);
    }
    return [
      CATALOGUE_HEADING,
      ...(view.guidance?.trim() ? [view.guidance.trim()] : []),
      ...[...groups].filter(([, names]) => names.length > 0).map(([group, names]) => `${group}: ${names.join(', ')}`),
    ].join('\n');
  }

  schemas(): LlmToolDefinition[] {
    return [{
      type: 'function',
      function: {
        name: LOAD_TOOLS,
        description: 'Load existing capability schemas for the requested work; no action is executed. Optionally declare explicit retrieval boundaries from the user’s request. Neither tool selection nor scope requires tags or manual classification.',
        parameters: {
          type: 'object',
          properties: {
            // Names are validated against the catalogue when loaded, so the schema does not repeat every tool name.
            names: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_TOOLS_PER_LOAD },
            retrievalScope: RETRIEVAL_SCOPE_PARAMETERS,
          },
          required: ['names'],
          additionalProperties: false,
        },
      },
    }, ...[...this.loaded].map(name => this.available.get(name)!)];
  }

  state(name: string): 'loaded' | 'loadable' | 'prohibited' {
    return !this.available.has(name) ? 'prohibited' : this.loaded.has(name) ? 'loaded' : 'loadable';
  }

  loadPermitted(names: string[]): string[] {
    const permitted = names.filter(name => this.available.has(name));
    for (const name of permitted) this.loaded.add(name);
    return permitted;
  }

  /** Loads the permitted entry readers of the routed families, or of every family while routing is undecided. */
  loadEntryReaders(families?: ReadonlySet<string>): string[] {
    return this.loadPermitted(FAMILY_ENTRY_TOOLS.filter(name => routedTool(name, families)));
  }

  /** A copy with the same permitted and loaded capabilities, for measuring a choice before making it. */
  copy(): ToolCatalog {
    const copy = new ToolCatalog([...this.available.values()]);
    for (const name of this.loaded) copy.loaded.add(name);
    return copy;
  }

  /** The routing families of the permitted capabilities. */
  families(): Set<string> {
    const families = new Set<string>();
    for (const name of this.available.keys()) {
      const family = toolFamily(name);
      if (family !== undefined) families.add(family);
    }
    return families;
  }

  requestedNames(value: unknown): string[] {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_TOOLS_PER_LOAD
      || value.some(name => typeof name !== 'string' || !this.available.has(name))) {
      throw new Error('Load between one and eight tool names from the permitted capability catalogue.');
    }
    return [...new Set(value as string[])];
  }

  load(names: string[]): { loaded: string[]; note: string } {
    const valid = this.requestedNames(names);
    for (const name of valid) this.loaded.add(name);
    return { loaded: valid, note: 'Schemas are available on the next model round. No action has been executed.' };
  }
}

const TOOLS_HEADER = /^\[tools:/i;
const VALID_TOOLS_HEADER = /^\[tools:\s*([\w.-]+(?:\s*,\s*[\w.-]+)*)\s*\]$/i;

interface UsageSection {
  /** Lower-case tool names; null for text that is always sent. */
  tools: string[] | null;
  text: string;
}

/**
 * Editable per-tool usage rules. A "[tools: a, b]" line starts a section that is sent only with a tool it names;
 * text before the first header, or under a header that does not parse, is always sent. Each section is sent once a turn.
 */
export class ToolUsageGuidance {
  private readonly sections: UsageSection[] = [];
  private readonly sent = new Set<number>();

  constructor(guidance = '') {
    let tools: string[] | null = null;
    let lines: string[] = [];
    const close = (): void => {
      const text = lines.join('\n').trim();
      if (text !== '') this.sections.push({ tools, text });
    };
    for (const line of guidance.split('\n')) {
      if (!TOOLS_HEADER.test(line.trim())) {
        lines.push(line);
        continue;
      }
      close();
      const header = VALID_TOOLS_HEADER.exec(line.trim());
      tools = header ? header[1]!.split(',').map(name => name.trim().toLowerCase()) : null;
      lines = header ? [] : [line];
    }
    close();
  }

  /** Sections for the turn's loaded or routed capabilities, and the always-sent text. */
  initial(catalog: ToolCatalog, families?: ReadonlySet<string>): string {
    return this.take(inFocusSection(catalog, families));
  }

  /** What initial() would send, without marking it sent. */
  preview(catalog: ToolCatalog, families?: ReadonlySet<string>): string {
    return this.take(inFocusSection(catalog, families), false);
  }

  /** Sections not yet sent for capabilities loaded later in the turn. */
  loaded(names: readonly string[]): string {
    const loaded = new Set(names.map(name => name.toLowerCase()));
    return this.take(section => section.tools !== null && section.tools.some(name => loaded.has(name)));
  }

  private take(include: (section: UsageSection) => boolean, mark = true): string {
    const texts: string[] = [];
    this.sections.forEach((section, index) => {
      if (this.sent.has(index) || !include(section)) return;
      if (mark) this.sent.add(index);
      texts.push(section.text);
    });
    return texts.join('\n');
  }
}

function inFocusSection(catalog: ToolCatalog, families?: ReadonlySet<string>): (section: UsageSection) => boolean {
  return section => section.tools === null || section.tools.some(name => catalog.inFocus(name, families));
}

export interface EntryReaderFit {
  /** The families whose entry readers were loaded and whose usage rules are sent; undefined while routing is undecided and within budget. */
  families: ReadonlySet<string> | undefined;
  /** Routed families left out to keep the tools layer within its budget, in the order they were left out. */
  dropped: string[];
  /** The tools layer with every routed family, and as loaded. */
  before: number;
  tokens: number;
}

/**
 * Loads the routed families' entry readers while the tools layer fits its budget. Over budget, routed families are left
 * out lowest routing score first (last in the fixed family order while routing is undecided): their entry readers are not
 * preloaded and their usage rules are sent when load_tools supplies a schema. Every capability stays listed and loadable,
 * and what the turn requires (core readers, other preloaded schemas, the rules for loaded tools and the always-sent rules)
 * is never left out, so required content alone can still exceed the budget.
 */
export function loadEntryReadersWithin(
  catalog: ToolCatalog, usage: ToolUsageGuidance, families: readonly string[] | undefined,
  measure: (trial: ToolCatalog, usageText: string) => number, budget: number, scores: Readonly<Record<string, number>> = {},
): EntryReaderFit {
  const size = (candidate: ReadonlySet<string> | undefined): number => {
    const trial = catalog.copy();
    trial.loadEntryReaders(candidate);
    return measure(trial, usage.preview(trial, candidate));
  };
  let kept: ReadonlySet<string> | undefined = families && new Set(families);
  const before = size(kept);
  let tokens = before;
  const dropped: string[] = [];
  if (before > budget) {
    const order: readonly string[] = Object.keys(ROUTING_FAMILIES);
    // Only a family with a permitted capability can be left out to any effect; the rest of a routed set is kept.
    const present = catalog.families();
    const idle = (families ?? []).filter(family => !present.has(family));
    const ranked = (families ?? order).filter(family => present.has(family))
      .sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || order.indexOf(a) - order.indexOf(b));
    const keep = (): ReadonlySet<string> => new Set([...idle, ...ranked]);
    // Undecided routing also puts the rules of tools outside every family in focus; an explicit set leaves those out first.
    if (families === undefined) {
      kept = keep();
      tokens = size(kept);
    }
    while (tokens > budget && ranked.length > 0) {
      dropped.push(ranked.pop()!);
      kept = keep();
      tokens = size(kept);
    }
  }
  catalog.loadEntryReaders(kept);
  return { families: kept, dropped, before, tokens };
}
