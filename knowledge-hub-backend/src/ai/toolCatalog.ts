import type { LlmToolDefinition } from './foundryClient.js';
import { RETRIEVAL_SCOPE_PARAMETERS } from './knowledge/retrievalScope.js';
import { toolFamily } from './decisionRouting.js';

const CORE_TOOLS = new Set([
  'search_knowledge_base', 'read_knowledge_record', 'search_library',
  'search_past_chats', 'read_past_chat', 'search_diagrams', 'read_diagram',
  'get_today_schedule', 'get_podcast_prep', 'list_tasks', 'get_discover_sources', 'get_discover_watchlist_records',
  'fetch_web_page', 'read_output', 'knowledge_count_tasks', 'knowledge_list_tasks', 'knowledge_list_changes',
]);
const DESCRIPTION_CHARS = 320;
/** Tools outside every routing family are never routed, so they always keep a short description. */
const UNFAMILIED_DESCRIPTION_CHARS = 120;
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
  /** Description length for routed entries; spoken turns use less. */
  descriptionChars?: number;
  /** Capability families routed for this turn. Without them every entry keeps its description. */
  families?: ReadonlySet<string>;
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
   * Every permitted capability stays listed and loadable. Loaded entries omit the description their schema already
   * carries; outside the routed families an entry shows only its name, or a short description when no family covers it.
   */
  describe(view: CatalogueView = {}): string {
    const chars = view.descriptionChars ?? DESCRIPTION_CHARS;
    const entry = (tool: LlmToolDefinition): string => {
      const name = tool.function.name;
      if (this.loaded.has(name)) return `${name} [loaded]`;
      const limit = this.inFocus(name, view.families) ? chars
        : toolFamily(name) === undefined ? Math.min(chars, UNFAMILIED_DESCRIPTION_CHARS) : 0;
      if (limit === 0) return name;
      const description = tool.function.description.replace(/\s+/g, ' ');
      return `${name}: ${description.slice(0, limit)}${description.length > limit ? '...' : ''}`;
    };
    return [
      '## Available capability catalogue',
      ...(view.guidance?.trim() ? [view.guidance.trim()] : []),
      ...[...this.available.values()].map(entry),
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
    return this.take(section => section.tools === null || section.tools.some(name => catalog.inFocus(name, families)));
  }

  /** Sections not yet sent for capabilities loaded later in the turn. */
  loaded(names: readonly string[]): string {
    const loaded = new Set(names.map(name => name.toLowerCase()));
    return this.take(section => section.tools !== null && section.tools.some(name => loaded.has(name)));
  }

  private take(include: (section: UsageSection) => boolean): string {
    const texts: string[] = [];
    this.sections.forEach((section, index) => {
      if (this.sent.has(index) || !include(section)) return;
      this.sent.add(index);
      texts.push(section.text);
    });
    return texts.join('\n');
  }
}
