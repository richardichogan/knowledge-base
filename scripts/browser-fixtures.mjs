// Only local fixture pages belong here. Live authentication is a separate journey.
const pages = new Map([
  'share-email', 'panel-typography', 'navigation', 'people', 'think-save', 'discover', 'sparks', 'today',
  'podcast-prep', 'auth-session', 'auth-callback', 'note-history', 'note-recovery', 'note-popout', 'note-links',
  'watchlists', 'markdown-export', 'diagram-theme', 'connections', 'note-copy', 'note-github', 'mural-boards',
].map(mode => [mode, `${mode}.html`]));
pages.set('chat', 'navigation.html?chat-only=1');
pages.set('project-pickers', 'navigation.html');
pages.set('watchlist-projects', 'watchlists.html');
pages.set('think-search', 'today.html?compare=think');
pages.set('imagine-brief', 'imagine-demo-brief.html');
pages.set('mural', 'diagram.html');

const diagramModes = new Set(['diagram', 'diagram-properties', 'diagram-drilldown', 'diagram-line-jumps', 'diagram-appearance']);
for (const mode of diagramModes) pages.set(mode, 'diagram.html');

export const browserModes = [...pages.keys()];

export function browserSelection(args) {
  const [selection, ...extra] = args;
  if (extra.length || (selection !== undefined && !selection.startsWith('--modes='))) {
    throw new Error('Usage: run-browser-checks.mjs [--modes=mode,mode]');
  }
  const modes = selection === undefined ? ['navigation', 'discover', 'today', 'chat'] : selection.slice('--modes='.length).split(',');
  if (new Set(modes).size !== modes.length || modes.some(mode => !pages.has(mode))) {
    throw new Error('Select only supported isolated browser fixture modes, each at most once.');
  }
  return modes.map(mode => ({ mode, page: pages.get(mode), diagram: diagramModes.has(mode) }));
}
