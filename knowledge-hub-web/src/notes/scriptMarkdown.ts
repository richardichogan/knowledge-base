interface ScriptBlock<B> { type: string; props?: unknown; children: B[] }

const UNSPOKEN = new Set(['image', 'video', 'audio', 'file']);

function spoken<B extends ScriptBlock<B>>(blocks: B[]): B[] {
  return blocks.filter(block => !UNSPOKEN.has(block.type)).map(block => ({ ...block, children: spoken(block.children) }));
}

/**
 * Script Markdown: each section heading as `##`, followed by its spoken text only.
 * Presenter directions, visuals, navigation and demo cues live in heading props and are left out.
 */
export function scriptMarkdown<B extends ScriptBlock<B>>(blocks: B[], toMarkdown: (blocks: B[]) => string): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === 'heading') {
      const title = toMarkdown([{ ...block, children: [] }]).trim().replace(/^#{1,6}\s*/, '');
      parts.push(`## ${title}`);
      const body = toMarkdown(spoken(block.children)).trim();
      if (body) parts.push(body);
    } else {
      const body = toMarkdown(spoken([block])).trim();
      if (body) parts.push(body);
    }
  }
  return `${parts.join('\n\n')}\n`;
}
