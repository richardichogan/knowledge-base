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

/** The part of a streaming reply made of finished sentences or lines, outside any open code block. */
export function completedSentences(markdown: string): string {
  let text = markdown;
  const fences = text.match(/```/g)?.length ?? 0;
  if (fences % 2 === 1) text = text.slice(0, text.lastIndexOf('```'));
  let end = 0;
  for (const match of text.matchAll(/[.!?]["')\]*_]*(?=\s)|\n/g)) end = match.index + match[0].length;
  return text.slice(0, end);
}

export interface SpeechOutput {
  speak: (text: string, id: number) => void;
  /** Cancels the piece with this id and everything queued after it. */
  cancelFrom: (id: number) => void;
}

/**
 * Speaks a reply a few sentences at a time while it streams. Streamed text is
 * provisional: if it is reset, Athena waits; if it is rewritten, she stops and
 * speaks again from the first sentence that changed.
 */
export class StreamedSpeech {
  private pieces: Array<{ text: string; id: number }> = [];
  private silenced = false;
  private readonly output: SpeechOutput;

  constructor(output: SpeechOutput) {
    this.output = output;
  }

  /** The reply streamed so far (markdown). */
  update(markdown: string): void {
    this.sync(speechText(completedSentences(markdown)), false);
  }

  /** The accepted reply, as it should be spoken in full. */
  finish(spoken: string): void {
    this.sync(spoken, true);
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

  private sync(text: string, final: boolean): void {
    if (this.silenced) return;
    const said = this.pieces.map(piece => piece.text).join('');
    if (text.startsWith(said)) {
      this.say(text.slice(said.length), final);
      return;
    }
    // Reset for a tool round: wait for the new text to pass what was said.
    if (!final && said.startsWith(text)) return;
    let kept = 0;
    let length = 0;
    while (kept < this.pieces.length && text.startsWith(said.slice(0, length + this.pieces[kept]!.text.length))) {
      length += this.pieces[kept]!.text.length;
      kept += 1;
    }
    this.output.cancelFrom(this.pieces[kept]!.id);
    this.pieces = this.pieces.slice(0, kept);
    this.say(text.slice(length), final);
  }

  private say(rest: string, final: boolean): void {
    // Sentences are spoken in groups (two first, then three) so intonation carries across them;
    // a rewrite re-speaks only from the group that changed. Unfinished groups wait for more text.
    const sentences: string[] = [];
    let carry = '';
    for (const sentence of rest.split(/(?<=[.!?]\s)/)) {
      if (sentence.replace(/^[\s.,;:]+/, '').trim() === '') {
        if (sentences.length > 0) sentences[sentences.length - 1] += sentence;
        else carry += sentence;
        continue;
      }
      sentences.push(carry + sentence);
      carry = '';
    }
    if (sentences.length === 0 && carry !== '' && final) {
      const last = this.pieces[this.pieces.length - 1];
      if (last) last.text += carry;
    }
    let index = 0;
    while (index < sentences.length) {
      const size = this.pieces.length === 0 ? 2 : 3;
      if (!final && sentences.length - index < size) break;
      const group = sentences.slice(index, index + size);
      index += size;
      const spoken = group.map(sentence => sentence.replace(/^[\s.,;:]+/, '').trim()).join(' ');
      const id = nextSpeechId();
      this.pieces.push({ text: group.join(''), id });
      this.output.speak(spoken, id);
    }
  }
}
