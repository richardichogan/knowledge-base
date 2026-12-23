/** React-free chat-link helpers, so non-React modules (notifications, jobs) can open the floating chat. */
import type { ChatLaunch } from '../context/AthenaContext';

export type ChatLinkLaunch = Omit<ChatLaunch, 'sequence'>;

const OPEN_CHAT_EVENT = 'athena:open-chat';

/** Asks the app (ChatLinkReceiver) to open a chat link, from code outside React. */
export function requestChatLink(url: string): void {
  window.dispatchEvent(new CustomEvent<string>(OPEN_CHAT_EVENT, { detail: url }));
}

export function onChatLinkRequest(handler: (url: string) => void): () => void {
  const listener = (event: Event): void => {
    const url = (event as CustomEvent<unknown>).detail;
    if (typeof url === 'string') handler(url);
  };
  window.addEventListener(OPEN_CHAT_EVENT, listener);
  return () => { window.removeEventListener(OPEN_CHAT_EVENT, listener); };
}

/** `/chat` path for a chat link with the given launch fields. */
export function chatHref(launch: ChatLinkLaunch): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(launch)) if (typeof value === 'string' && value !== '') params.set(key, value);
  const query = params.toString();
  return query === '' ? '/chat' : `/chat?${query}`;
}
