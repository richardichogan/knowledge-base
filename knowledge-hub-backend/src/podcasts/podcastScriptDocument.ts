import { randomUUID } from 'node:crypto';
import { SCRIPT_COLOUR_VALUES, scriptLines, type AnnotatedScriptRun } from './scriptAnnotations.js';
import type { ScriptCard } from './podcastEpisodeStore.js';

function inline(runs: AnnotatedScriptRun[]): Array<Record<string, unknown>> {
  return runs.map(run => run.cue
    ? { type: 'scriptCue', props: { cue: run.cue } }
    : { type: 'text', text: run.text, styles: run.colour ? { textColor: SCRIPT_COLOUR_VALUES[run.colour] } : {} });
}

function body(text: string): Array<Record<string, unknown>> {
  return scriptLines(text).map(line => ({
    type: line.heading ? 'heading' : 'paragraph',
    ...(line.heading ? { props: { level: line.heading } } : {}),
    content: inline(line.runs),
  }));
}

/** Convert the episode's spoken material into editable Script sections; legacy bullets remain in episode storage. */
export function podcastScriptBlocks(intro: string, cards: readonly ScriptCard[]): Array<Record<string, unknown>> {
  const ids = new Set(cards.map(card => card.id));
  if (ids.size !== cards.length) throw new Error('Podcast topic IDs are duplicated; the existing script was not changed.');
  let introId = randomUUID();
  while (ids.has(introId)) introId = randomUUID();
  const section = (id: string, title: string, text: string): Record<string, unknown> => ({
    id, type: 'heading', props: { level: 2, scriptSection: true },
    content: title ? [{ type: 'text', text: title, styles: {} }] : [],
    children: body(text),
  });
  return [
    section(introId, 'Intro', intro),
    ...cards.map(card => section(card.id, card.title, card.synopsis)),
    { type: 'paragraph', content: [] },
  ];
}
