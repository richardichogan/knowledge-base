import type { ChatMessage } from '../types';
import type { ContentType } from '../notes/constants';

export type AthenaThinkContentType = Extract<ContentType, 'blog' | 'newsletter'>;

export interface PendingThinkSave {
  response: ChatMessage;
  messageIndex: number;
  projectId: string;
  projectName: string;
  title: string;
  prompt: string;
}

function stripMarkdownForTitle(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>#-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function deriveThinkTitle(response: string, projectName?: string): string {
  const heading = response
    .split('\n')
    .map((line) => line.trim())
    .find((line) => /^#{1,3}\s+\S/.test(line));
  const source = stripMarkdownForTitle(heading ?? response).split(/[.!?\n]/)[0]?.trim() ?? '';
  const title = source === '' ? 'Athena response' : source.slice(0, 90);
  return projectName && projectName !== 'personal' ? `${projectName}: ${title}` : title;
}


export function inferAthenaContentType(response: string, prompt: string, title: string): AthenaThinkContentType | null {
  const titleText = stripMarkdownForTitle(title).toLowerCase();
  const combined = `${title}\n${prompt}\n${response}`.toLowerCase();
  const newsletterSignal =
    /\bnewsletter\b/.test(combined) ||
    /\breaching for the cloud\b/.test(combined) ||
    /\bedition\s+\d+\b/.test(titleText);
  const blogSignal =
    /\bblog post\b/.test(combined) ||
    /\bquick post\b/.test(combined) ||
    /\bfull post\b/.test(combined) ||
    /\bcms package\b/.test(combined) ||
    /\bthe microsoft cloud blog\b/.test(combined);

  if (newsletterSignal && !blogSignal) return 'newsletter';
  if (blogSignal && !newsletterSignal) return 'blog';
  if (/\bnewsletter edition\b/.test(titleText)) return 'newsletter';
  return null;
}

export function parseAthenaThinkContentTypeChoice(text: string): AthenaThinkContentType | null {
  const normalised = text.trim().toLowerCase();
  if (/\bnewsletter\b/.test(normalised)) return 'newsletter';
  if (/\bblog\b/.test(normalised)) return 'blog';
  return null;
}
