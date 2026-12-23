import type { AthenaPageContext } from '../context/AthenaContext';

const SESSION_STORAGE_KEY_STANDALONE = 'kh-athena-session-id-standalone';
const SESSION_STORAGE_KEY_WIDGET = 'kh-athena-session-id-widget';
const SESSION_STORAGE_KEY_PAGE = 'kh-athena-session-id-page';

export function chatStorageKey(options: {
  fixed: boolean; standalone: boolean; reflectionDate: string | null; linked: boolean; compact: boolean; persona: string; clean?: boolean;
}): string {
  if (options.fixed) return '';
  // An evening reflection keeps one chat per date, whether it is open in the phone app or the floating chat.
  if (options.reflectionDate !== null) return `${SESSION_STORAGE_KEY_STANDALONE}-reflection-${options.reflectionDate}`;
  if (options.standalone) return SESSION_STORAGE_KEY_STANDALONE;
  if (options.linked) return '';
  // A clean floating chat keeps its own conversation so the page conversation is still there to go back to.
  if (options.clean === true) return FLOATING_CLEAN_CHAT_STORAGE_KEY;
  return options.compact ? SESSION_STORAGE_KEY_WIDGET : `${SESSION_STORAGE_KEY_PAGE}-${options.persona}`;
}

/** The floating chat's clean conversation (no page content). */
export const FLOATING_CLEAN_CHAT_STORAGE_KEY = `${SESSION_STORAGE_KEY_WIDGET}-clean`;

/** The transcript only keeps a marker for these pages, not their current saved state. */
export function turnPageContext(page: AthenaPageContext | undefined, options: {
  dismissed: boolean; first: boolean; linkedPanel: boolean; lastKey: string | null;
}): { pageContext: AthenaPageContext; key: string } | undefined {
  if (!page || options.dismissed) return undefined;
  const key = `${page.type}:${page.id ?? ''}:${page.title}:${page.detail ?? ''}:${page.images ?? ''}:`
    + `${JSON.stringify(page.thinkNavigation ?? null)}:${JSON.stringify(page.noteFiling ?? null)}`;
  if (options.first || options.lastKey !== key || options.linkedPanel || page.type === 'daily reflection'
      || page.type === 'company' || page.type === 'person' || page.watchlistDraft !== undefined) {
    return { pageContext: page, key };
  }
  return undefined;
}

const LAST_SHARE_STORAGE_KEY = 'kh-athena-last-share';

/** A second delivery of the same share within this window is treated as a duplicate. */
const REPEAT_SHARE_WINDOW_MS = 2 * 60_000;

interface SharedLink { title: string; url: string; text: string }

export function hasShareParams(params: URLSearchParams): boolean {
  return ['title', 'url', 'text'].some((key) => (params.get(key) ?? '').trim() !== '');
}

/** Share params, with the link pulled out of `text` when the sharing app puts it there (Android usually does). */
export function readSharedLink(params: URLSearchParams): SharedLink {
  const title = (params.get('title') ?? '').trim();
  let url = (params.get('url') ?? '').trim();
  let text = (params.get('text') ?? '').trim();
  if (url === '') {
    const found = /https?:\/\/\S+/.exec(text);
    if (found !== null) {
      url = found[0];
      text = text.replace(found[0], '').trim();
    }
  }
  if (text === url || text === title) text = '';
  return { title, url, text };
}

export function isRepeatShare(share: SharedLink): boolean {
  const key = `${share.url}|${share.title}|${share.text}`;
  try {
    const previous = JSON.parse(window.sessionStorage.getItem(LAST_SHARE_STORAGE_KEY) ?? 'null') as { key: string; at: number } | null;
    const repeat = previous !== null && previous.key === key && Date.now() - previous.at < REPEAT_SHARE_WINDOW_MS;
    window.sessionStorage.setItem(LAST_SHARE_STORAGE_KEY, JSON.stringify({ key, at: Date.now() }));
    return repeat;
  } catch {
    return false;
  }
}

export type ReflectionPhase = 'ready' | 'dump' | 'conversation' | 'finishing' | 'complete';

export const REFLECTION_PHASE_PREFIX = 'athena-evening-reflection-phase-';

export function readReflectionPhase(date: string): ReflectionPhase {
  try {
    const saved = window.localStorage.getItem(`${REFLECTION_PHASE_PREFIX}${date}`);
    return saved === 'conversation' || saved === 'complete' ? saved : 'ready';
  } catch {
    return 'ready';
  }
}
