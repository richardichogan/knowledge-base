/** Exact, case-sensitive matching for "replace every occurrence" note edits. Shared by the backend checks and the live editor. */

const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

export function nextMatch(text: string, find: string, wholeWord: boolean, from = 0): number {
  if (find === '') return -1;
  for (let at = text.indexOf(find, from); at >= 0; at = text.indexOf(find, at + 1)) {
    if (!wholeWord) return at;
    const before = text[at - 1];
    const after = text[at + find.length];
    if (!(before !== undefined && WORD_CHARACTER.test(before)) && !(after !== undefined && WORD_CHARACTER.test(after))) return at;
  }
  return -1;
}

export function replaceMatches(text: string, find: string, replacement: string, wholeWord: boolean): { text: string; count: number } {
  let out = '';
  let from = 0;
  let count = 0;
  for (let at = nextMatch(text, find, wholeWord, 0); at >= 0; at = nextMatch(text, find, wholeWord, from)) {
    out += text.slice(from, at) + replacement;
    from = at + find.length;
    count++;
  }
  return { text: out + text.slice(from), count };
}

/** The cells of a table row as Athena sees it ("| a | b |" or "a | b"), or null unless it has two or more cells. */
export function tableRowCells(text: string): string[] | null {
  const trimmed = text.trim();
  if (!trimmed.includes('|')) return null;
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') { cell += '|'; i++; continue; }
    if (trimmed[i] === '|') { cells.push(cell.trim()); cell = ''; continue; }
    cell += trimmed[i];
  }
  cells.push(cell.trim());
  if (trimmed.startsWith('|')) cells.shift();
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) cells.pop();
  return cells.length >= 2 ? cells : null;
}

export interface TableRowSpan { row: number; cell: number; find: string[]; replace: string[] }

/**
 * A find/replace copied across adjacent cells of one table row ("renewals | Pending result" → "renewals | 69%").
 * Inner cells must match whole; the first may end with, and the last begin with, its part. Null unless the
 * replacement has the same number of cells and the span occurs exactly once in `rows` (each row's cell texts).
 */
export function tableRowSpan(rows: readonly (readonly string[])[], find: string, replacement: string): TableRowSpan | null {
  const wanted = tableRowCells(find);
  const written = tableRowCells(replacement);
  if (!wanted || !written || wanted.length !== written.length || wanted.some(part => part === '')) return null;
  const last = wanted.length - 1;
  let found: TableRowSpan | null = null;
  for (const [row, cells] of rows.entries()) {
    for (let start = 0; start + last < cells.length; start++) {
      const fits = wanted.every((part, i) => {
        const text = (cells[start + i] ?? '').trim();
        return i === 0 ? text.endsWith(part) : i === last ? text.startsWith(part) : text === part;
      });
      if (!fits) continue;
      if (found) return null;
      found = { row, cell: start, find: wanted, replace: written };
    }
  }
  return found;
}

/** Where a span part sits in its cell's text: the first part ends the cell, every other part starts it. */
export function tableRowSpanOffset(text: string, part: string, index: number): number {
  return index === 0 ? text.lastIndexOf(part) : text.indexOf(part);
}
