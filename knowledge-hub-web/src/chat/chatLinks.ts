/**
 * Chat links (`/chat?session=…&output=…`) open the floating chat on desktop, keeping the
 * current page; phones and share-target launches keep the full-screen chat app at /chat.
 */
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAthenaContext } from '../context/AthenaContext';
import type { ChatLinkLaunch } from './chatLinkRequests';
import { hasShareParams } from './sessionLaunch';
import { isMobileViewport } from './useChatViewport';

export { chatHref, onChatLinkRequest, requestChatLink, type ChatLinkLaunch } from './chatLinkRequests';

/** The floating-chat launch for a same-origin /chat link, or null for anything else. */
export function parseChatLaunch(url: string, origin: string): ChatLinkLaunch | null {
  let parsed: URL;
  try {
    parsed = new URL(url, origin);
  } catch {
    return null;
  }
  if (parsed.origin !== origin || parsed.pathname !== '/chat') return null;
  const launch: ChatLinkLaunch = {};
  const read = (name: string): string | undefined => {
    const value = parsed.searchParams.get(name)?.trim();
    return value ? value : undefined;
  };
  const session = read('session');
  const output = read('output');
  const message = read('message');
  const skill = read('skill');
  const reflectionDate = read('reflectionDate');
  if (session !== undefined) launch.session = session;
  if (output !== undefined) launch.output = output;
  if (message !== undefined) launch.message = message;
  if (skill !== undefined) launch.skill = skill;
  if (reflectionDate !== undefined) launch.reflectionDate = reflectionDate;
  return launch;
}

/** True when this link must open the full-screen chat app rather than the floating chat. */
export function opensStandaloneChat(url: string, origin: string): boolean {
  if (isMobileViewport() || window.location.pathname === '/chat') return true;
  try {
    return hasShareParams(new URL(url, origin).searchParams);
  } catch {
    return true;
  }
}

/** Opens a chat link: the floating chat on desktop, /chat on phones. */
export function useOpenChatLink(): (url: string) => void {
  const navigate = useNavigate();
  const { openChat } = useAthenaContext();
  return useCallback((url: string): void => {
    const origin = window.location.origin;
    const launch = parseChatLaunch(url, origin);
    if (launch === null) return;
    if (opensStandaloneChat(url, origin)) {
      const parsed = new URL(url, origin);
      void navigate(`${parsed.pathname}${parsed.search}`);
      return;
    }
    openChat(launch);
  }, [navigate, openChat]);
}

/** Navigates to an in-app path, opening chat links in the floating chat on desktop. */
export function useOpenAppPath(): (path: string) => void {
  const navigate = useNavigate();
  const openChatLink = useOpenChatLink();
  return useCallback((path: string): void => {
    if (parseChatLaunch(path, window.location.origin) !== null) openChatLink(path);
    else void navigate(path);
  }, [navigate, openChatLink]);
}
