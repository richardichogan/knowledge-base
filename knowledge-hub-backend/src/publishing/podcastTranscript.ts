import { ValidationError } from '../types/errors.js';
import { isPresenter } from '../podcasts/podcastHosts.js';

export interface TranscriptSegment { speaker: string; timestamp: string; text: string }
export interface TranscriptQuote { quote: string; speaker: string; timestamp: string | null }

const HEADER = /^(.+?) \((\d{1,2}(?::\d{2}){1,2})(?:\.\d+)?\)\s*$/gm;
const WORD = /[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu;
const ELLIPSIS = /\.{3}|…/;
const MIN_QUOTE_WORDS = 6;
const SECONDS_PER_MINUTE = 60;
/** Longest quote a card shows. Longer sentences are not offered, since cutting one would end the quote mid-sentence. */
export const PODCAST_QUOTE_LIMIT = 280;
const QUOTE_REPAIR_TARGET = 200;

/** Speaker turns of an uploaded transcript, e.g. "Sam R (46:26.120)" followed by what was said. */
export function transcriptSegments(transcript: string): TranscriptSegment[] {
  const headers = [...transcript.matchAll(HEADER)];
  return headers.map((header, index) => {
    const [line, speaker, timestamp] = header;
    if (!speaker || !timestamp) throw new Error('Incomplete transcript speaker header.');
    return { speaker: speaker.trim(), timestamp,
      text: transcript.slice(header.index + line.length, headers[index + 1]?.index ?? transcript.length).trim() };
  });
}

function words(value: string): string[] {
  return value.normalize('NFKC').toLowerCase().replace(/[‘’ʼ`]/g, "'").match(WORD) ?? [];
}

/**
 * Source-only options: consecutive whole sentences of one turn joined up to about targetCharacters, so short sentences
 * combine with their neighbours. A sentence longer than the card limit is never offered or cut, so every option is a
 * complete thought that starts and ends on sentence boundaries.
 */
export function transcriptQuoteOptions(transcript: string, maxCharacters: number, targetCharacters = maxCharacters): TranscriptQuote[] {
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1 || !Number.isSafeInteger(targetCharacters)
    || targetCharacters < 1 || targetCharacters > maxCharacters) {
    throw new ValidationError('The transcript quote limits must be positive integers, with the target within the limit.');
  }
  const options: TranscriptQuote[] = [];
  const sentences = new Intl.Segmenter('en-GB', { granularity: 'sentence' });
  for (const turn of transcriptSegments(transcript)) {
    let quote = '';
    const append = (): void => {
      if (words(quote).length >= MIN_QUOTE_WORDS) options.push({ quote, speaker: turn.speaker, timestamp: turn.timestamp });
      quote = '';
    };
    for (const { segment } of sentences.segment(turn.text)) {
      const sentence = segment.trim();
      if (!sentence) continue;
      if (sentence.length > maxCharacters) { append(); continue; }
      const reachedTarget = quote.length >= targetCharacters && words(quote).length >= MIN_QUOTE_WORDS;
      if (quote && (reachedTarget || quote.length + 1 + sentence.length > maxCharacters)) append();
      quote += `${quote ? ' ' : ''}${sentence}`;
    }
    append();
  }
  return options;
}

function seconds(timestamp: string): number {
  return timestamp.replace(/\.\d+$/, '').split(':').reduce((total, part) => total * SECONDS_PER_MINUTE + Number(part), 0);
}

function sameSpeaker(segment: string, given: string): boolean {
  const a = segment.replace(/\s+/g, ' ').trim().toLowerCase();
  const b = given.replace(/\s+/g, ' ').trim().toLowerCase();
  return !!b && (a === b || a.startsWith(`${b} `));
}

/** Each ellipsis-separated piece must be a contiguous run of the speaker's words, in order; punctuation may differ. */
function containsQuote(segment: string[], pieces: string[][]): boolean {
  let from = 0;
  for (const piece of pieces) {
    let found = -1;
    for (let start = from; start + piece.length <= segment.length; start++) {
      if (piece.every((word, offset) => segment[start + offset] === word)) { found = start; break; }
    }
    if (found < 0) return false;
    from = found + piece.length;
  }
  return true;
}

/** The transcript turn that verbatim contains the quote, or null. */
export function findTranscriptQuote(transcript: string, quote: TranscriptQuote): TranscriptSegment | null {
  const pieces = quote.quote.split(ELLIPSIS).map(words).filter(piece => piece.length);
  if (pieces.flat().length < MIN_QUOTE_WORDS) return null;
  return transcriptSegments(transcript).find(segment => sameSpeaker(segment.speaker, quote.speaker)
    && (quote.timestamp === null || seconds(segment.timestamp) === seconds(quote.timestamp))
    && containsQuote(words(segment.text), pieces)) ?? null;
}

/** The whole sentences of the turn that hold the quote's words, or null for an ellipsis quote or when they exceed the limit. */
function wholeSentenceQuote(segment: TranscriptSegment, quote: string, maxCharacters: number): string | null {
  if (ELLIPSIS.test(quote)) return null;
  const target = words(quote);
  const all = words(segment.text);
  let at = -1;
  for (let start = 0; start + target.length <= all.length && at < 0; start++) {
    if (target.every((word, offset) => all[start + offset] === word)) at = start;
  }
  if (at < 0) return null;
  let cursor = 0;
  let first: { start: number } | null = null;
  let last: { end: number } | null = null;
  for (const part of new Intl.Segmenter('en-GB', { granularity: 'sentence' }).segment(segment.text)) {
    const from = cursor;
    cursor += words(part.segment).length;
    if (cursor > from && from < at + target.length && cursor > at) {
      first ??= { start: part.index };
      last = { end: part.index + part.segment.length };
    }
  }
  if (!first || !last) return null;
  const whole = segment.text.slice(first.start, last.end).trim();
  return whole.length <= maxCharacters ? whole : null;
}

/**
 * Replacement for a quote card text that was cut mid-sentence or whose attribution is unusable. The same turn's whole
 * sentences are used when they fit; otherwise an unused complete-sentence option from the transcript. The words,
 * speaker and timestamp always come from the transcript, never from a model.
 */
export function repairTranscriptQuote(transcript: string, current: TranscriptQuote, maxCharacters: number, avoid: string[]): TranscriptQuote | null {
  const clock = current.timestamp?.replace(/\.\d+$/, '') ?? null;
  const segment = findTranscriptQuote(transcript, { ...current, timestamp: clock && /^\d{1,2}(?::\d{2}){1,2}$/.test(clock) ? clock : null });
  const taken = new Set(avoid.map(other => words(other).join(' ')));
  const whole = segment ? wholeSentenceQuote(segment, current.quote, maxCharacters) : null;
  if (segment && whole && !taken.has(words(whole).join(' '))) return { quote: whole, speaker: segment.speaker, timestamp: segment.timestamp };
  const options = transcriptQuoteOptions(transcript, maxCharacters, Math.min(maxCharacters, QUOTE_REPAIR_TARGET))
    .filter(option => isPresenter(option.speaker) && !taken.has(words(option.quote).join(' ')));
  return options.find(option => option.speaker === segment?.speaker && option.timestamp === segment.timestamp) ?? options[0] ?? null;
}

export function assertTranscriptQuote(transcript: string | null, quote: TranscriptQuote): TranscriptSegment {
  if (!transcript || !transcriptSegments(transcript).length) {
    throw new ValidationError('The episode transcript has no speaker and timestamp lines, so this quote cannot be verified.');
  }
  const segment = findTranscriptQuote(transcript, quote);
  if (!segment) {
    throw new ValidationError(`The quote is not verbatim in ${quote.speaker}'s transcript turn${quote.timestamp ? ` at ${quote.timestamp}` : ''}. Use the speaker's exact words of at least ${MIN_QUOTE_WORDS} words.`);
  }
  return segment;
}
