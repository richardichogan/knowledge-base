import type { ScriptVisualScene } from './scriptVisuals.js';
import { parseVisualDeck, visualDeckText } from './visualDeck.js';

const MAX_STEPS = 8;
/** Layouts that are a picture or a single statement have no row of labels to restack. */
const NOT_RESTACKED = new Set(['photos', 'split', 'statement', 'steps']);

/**
 * A slide whose horizontal layout will not fit is shown instead as one numbered column of the same words, which
 * only ever grows downward and shrinks to fit. Returns the scene unchanged when it is not a restackable deck.
 */
export function verticalDeckScene(scene: ScriptVisualScene): ScriptVisualScene {
  const composition = scene.composition;
  const deck = composition?.deck;
  if (!composition || !deck || NOT_RESTACKED.has(deck.layout)) return scene;
  const lines = visualDeckText(deck);
  if (!lines.length) return scene;
  const size = Math.ceil(lines.length / MAX_STEPS);
  const steps: Array<{ text: string; reveal: number }> = [];
  for (let i = 0; i < lines.length; i += size) steps.push({ text: lines.slice(i, i + size).join(' \u2013 '), reveal: 0 });
  try {
    return { ...scene, composition: { ...composition, deck: parseVisualDeck({ layout: 'steps', heading: '', steps }, scene.items.length) } };
  } catch {
    return scene;
  }
}
