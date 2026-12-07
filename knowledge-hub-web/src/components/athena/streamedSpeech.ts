import { stripMarkdownForSpeech } from './speech';

let lastSpeechId = 0;

/** A unique, increasing id for one spoken piece, so later pieces can be cancelled. */
export function nextSpeechId(): number {
  lastSpeechId += 1;
  return lastSpeechId;
}

/** Plain text to say for markdown, with any unpaired markdown symbols removed. */
export function speechText(markdown: string): string {
  return stripMarkdownForSpeech(markdown).replace(/[*_`#]+/g, '').replace(/\s{2,}/g, ' ').trim();
}

/** Silence before a piece that continues the same paragraph, and before one that starts a new paragraph. */
export const SENTENCE_PAUSE_MS = 150;
export const PARAGRAPH_PAUSE_MS = 500;
/** Later pieces carry up to this many sentences, so intonation runs across them. */
const GROUP_SIZE = 2;

export interface Sentence { text: string; words: string[]; paragraph: number }

function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
}

/**
 * The reply's sentences in speaking order, each with its paragraph. While the reply streams
 * (`final` false) the last sentence is left out: it is either unfinished or the end of a tool
 * preamble, and is only safe to say once more of the reply follows it.
 */
export function speakableSentences(markdown: string, final: boolean): Sentence[] {
  let text = markdown;
  const fences = text.match(/```/g)?.length ?? 0;
  if (fences % 2 === 1) text = text.slice(0, text.lastIndexOf('```'));
  const sentences: Sentence[] = [];
  text.split(/\n[ \t]*\n/).forEach((block, paragraph) => {
    for (const sentence of speechText(block).split(/(?<=[.!?…]["')\]]*)\s+/)) {
      const clean = sentence.replace(/^[\s.,;:]+/, '').trim();
      if (wordsOf(clean).length > 0) sentences.push({ text: clean, words: wordsOf(clean), paragraph });
    }
  });
  return final ? sentences : sentences.slice(0, -1);
}

/** The same sentence, allowing for small rewording when a reply is regenerated. */
function sameSentence(a: string[], b: string[]): boolean {
  if (a.join(' ') === b.join(' ')) return true;
  if (a.length < 4 || b.length < 4) return false;
  const left = new Set(a);
  const right = new Set(b);
  const shared = [...left].filter(word => right.has(word)).length;
  return shared / new Set([...left, ...right]).size >= 0.7;
}

export interface SpeechOutput {
  speak: (text: string, id: number, pauseMs: number) => void;
  /** Cancels the piece with this id and everything queued after it. */
  cancelFrom: (id: number) => void;
  /** Whether any of this piece has already been heard. */
  heard: (id: number) => boolean;
}

/**
 * Speaks a reply while it streams. The first sentence goes as soon as it is safely finished;
 * later sentences follow in short groups with a brief pause, longer between paragraphs.
 * Streamed text is provisional (tool rounds and checks can reset or rewrite it), so a sentence
 * that has been said is never said again; a rewrite only replaces pieces not yet heard.
 */
export class StreamedSpeech {
  private pieces: Array<{ id: number; sentences: Sentence[] }> = [];
  private silenced = false;
  private readonly output: SpeechOutput;

  constructor(output: SpeechOutput) {
    this.output = output;
  }

  /** The reply streamed so far (markdown). */
  update(markdown: string): void {
    this.sync(speakableSentences(markdown, false), false);
  }

  /** The accepted reply (markdown), to be spoken in full. */
  finish(markdown: string): void {
    this.sync(speakableSentences(markdown, true), true);
  }

  /** Stops everything this reply has queued or is saying. */
  cancel(): void {
    const first = this.pieces[0];
    if (first) this.output.cancelFrom(first.id);
    this.pieces = [];
  }

  /** He interrupted or pressed stop: say nothing more of this reply. */
  silence(): void {
    this.cancel();
    this.silenced = true;
  }

  private said(): Sentence[] {
    return this.pieces.flatMap(piece => piece.sentences);
  }

  private sync(sentences: Sentence[], final: boolean): void {
    if (this.silenced) return;
    let said = this.said();
    let next = 0;
    const fresh: Sentence[] = [];
    for (const sentence of sentences) {
      if (fresh.length === 0) {
        const match = said.findIndex((old, index) => index >= next && sameSentence(old.words, sentence.words));
        if (match >= 0) { next = match + 1; continue; }
        // Already said earlier (a regenerated reply repeating itself): never say it twice.
        if (said.some(old => sameSentence(old.words, sentence.words))) continue;
        if (next < said.length) {
          this.dropUnheardFrom(said[next]!);
          said = this.said();
          next = said.length;
        }
      } else if (said.some(old => sameSentence(old.words, sentence.words))) {
        continue;
      }
      fresh.push(sentence);
    }
    this.say(fresh, final);
  }

  /** The reply changed from `sentence` on: cancel the pieces from there that nobody has heard yet. */
  private dropUnheardFrom(sentence: Sentence): void {
    const index = this.pieces.findIndex(piece => piece.sentences.includes(sentence));
    let from = index;
    while (from < this.pieces.length && from >= 0 && this.output.heard(this.pieces[from]!.id)) from += 1;
    if (from < 0 || from >= this.pieces.length) return;
    this.output.cancelFrom(this.pieces[from]!.id);
    this.pieces = this.pieces.slice(0, from);
  }

  private say(sentences: Sentence[], final: boolean): void {
    let index = 0;
    while (index < sentences.length) {
      const first = this.pieces.length === 0;
      const paragraph = sentences[index]!.paragraph;
      let end = index + 1;
      if (!first) {
        while (end < sentences.length && end - index < GROUP_SIZE && sentences[end]!.paragraph === paragraph) end += 1;
        // Wait for a fuller group unless the paragraph or the reply has ended.
        const complete = end - index === GROUP_SIZE || end < sentences.length || final;
        if (!complete) return;
      }
      const group = sentences.slice(index, end);
      const previous = this.pieces[this.pieces.length - 1]?.sentences.at(-1);
      const pauseMs = previous === undefined ? 0 : previous.paragraph !== paragraph ? PARAGRAPH_PAUSE_MS : SENTENCE_PAUSE_MS;
      const id = nextSpeechId();
      this.pieces.push({ id, sentences: group });
      this.output.speak(group.map(sentence => sentence.text).join(' '), id, pauseMs);
      index = end;
    }
  }
}
