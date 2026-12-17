import type { ConversationMessage } from '../types/aiContext.js';
import { dialogueRequestText } from './dialoguePolicy.js';

/** Spoken pace used to turn a requested duration into a word budget. */
export const SCRIPT_WORDS_PER_MINUTE = 140;
/** A script below this pace for the shortest requested duration is too short to be delivered as asked. */
const SHORTEST_WORDS_PER_MINUTE = 130;
const DURATION_MINUTES = { min: 3, max: 180 };
const MINUTES_PER_HOUR = 60;
const HALF = 0.5;
const NAMED_HOURS: Record<string, number> = { 'half an hour': HALF, 'an hour': 1, 'an hour and a half': 1 + HALF };

export interface ScriptDuration { minMinutes: number; maxMinutes: number }

const RANGE = /\b(\d{1,3})\s*(?:-|–|—|to)\s*(\d{1,3})[\s-]*min(?:ute)?s?\b/i;
const SINGLE = /\b(\d{1,3})[\s-]*min(?:ute)?s?\b(?!\s+(?:ago|later|before|after|from now))/i;
const HOURS = /\b(half an hour|an hour and a half|an hour|(\d(?:\.\d)?)\s*hours?)\b/i;

function duration(minMinutes: number, maxMinutes = minMinutes): ScriptDuration | null {
  return minMinutes >= DURATION_MINUTES.min && maxMinutes >= minMinutes && maxMinutes <= DURATION_MINUTES.max
    ? { minMinutes, maxMinutes } : null;
}

/** The spoken length a message asks for, if it states one ("30-45 minute", "40 minutes", "half an hour"). */
export function parseScriptDuration(message: string): ScriptDuration | null {
  const text = dialogueRequestText(message);
  const range = RANGE.exec(text);
  if (range) {
    const [, from, to] = range;
    const requested = duration(Number(from), Number(to));
    if (requested) return requested;
  }
  const single = SINGLE.exec(text);
  if (single) {
    const requested = duration(Number(single[1]));
    if (requested) return requested;
  }
  const hours = HOURS.exec(text);
  if (!hours) return null;
  const [, , numeric] = hours;
  const count = numeric === undefined ? NAMED_HOURS[hours[0].toLowerCase()] : Number(numeric);
  return count === undefined ? null : duration(Math.round(count * MINUTES_PER_HOUR));
}

/** The duration the user asked for: in this message, or else the most recent earlier request in the conversation. */
export function requestedScriptDuration(history: ConversationMessage[], userMessage: string): ScriptDuration | null {
  const current = parseScriptDuration(userMessage);
  if (current) return current;
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]!;
    if (message.role !== 'user') continue;
    const found = parseScriptDuration(message.content);
    if (found) return found;
  }
  return null;
}

/** Words that will be spoken: headings, presenter cues in [brackets] and markdown markers are not counted. */
export function spokenWordCount(markdown: string): number {
  return markdown.split('\n')
    .filter(line => !/^\s*#{1,6}\s/.test(line))
    .join(' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[*_`>#|]/g, ' ')
    .split(/\s+/)
    .filter(word => /[\p{L}\p{N}]/u.test(word)).length;
}

export interface ScriptLengthCheck { words: number; minWords: number; targetWords: number; maxWords: number; minutes: number; duration: ScriptDuration }

export function checkScriptLength(words: number, duration: ScriptDuration): ScriptLengthCheck {
  const midpoint = (duration.minMinutes + duration.maxMinutes) * HALF;
  return {
    words, duration,
    minWords: duration.minMinutes * SHORTEST_WORDS_PER_MINUTE,
    targetWords: Math.round(midpoint * SCRIPT_WORDS_PER_MINUTE),
    maxWords: duration.maxMinutes * SCRIPT_WORDS_PER_MINUTE,
    minutes: Math.round(words / SCRIPT_WORDS_PER_MINUTE),
  };
}

export const scriptTooShort = (check: ScriptLengthCheck): boolean => check.words < check.minWords;

export function describeDuration(duration: ScriptDuration): string {
  return duration.minMinutes === duration.maxMinutes ? `${duration.minMinutes} minutes` : `${duration.minMinutes}–${duration.maxMinutes} minutes`;
}
