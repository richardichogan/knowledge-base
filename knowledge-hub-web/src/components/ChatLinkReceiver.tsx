/**
 * Opens Athena chat links without leaving the current page: on desktop they open the floating
 * chat at the linked conversation; on phones they open the full-screen chat app (/chat).
 * - Athena Desktop sends them over the desktop bridge (athena-desktop/src/main.ts).
 * - The installed PWA receives them through the launch queue (manifest launch_handler "focus-existing").
 * - In-app code outside React asks through `requestChatLink`; plain `/chat` anchors are intercepted.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDesktop } from '../types/desktop';
import { onChatLinkRequest, opensStandaloneChat, parseChatLaunch, useOpenChatLink } from '../chat/chatLinks';

interface LaunchParams { targetURL?: string }
interface LaunchQueue { setConsumer(consumer: (params: LaunchParams) => void): void }

export function ChatLinkReceiver(): null {
  const navigate = useNavigate();
  const openChatLink = useOpenChatLink();
  useEffect(() => {
    const launchQueue = (window as Window & { launchQueue?: LaunchQueue }).launchQueue;
    launchQueue?.setConsumer((params) => { if (params.targetURL) openChatLink(params.targetURL); });
    const desktop = getDesktop();
    const stopChat = desktop?.onOpenChat?.(openChatLink);
    const stopPath = desktop?.onOpenPath?.((path) => { void navigate(path); });
    const stopRequest = onChatLinkRequest(openChatLink);
    const onClick = (event: MouseEvent): void => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
      if (!anchor || anchor.hasAttribute('download')) return;
      const origin = window.location.origin;
      if (parseChatLaunch(anchor.href, origin) === null || opensStandaloneChat(anchor.href, origin)) return;
      event.preventDefault();
      openChatLink(anchor.href);
    };
    document.addEventListener('click', onClick, true);
    return () => { stopChat?.(); stopPath?.(); stopRequest(); document.removeEventListener('click', onClick, true); };
  }, [navigate, openChatLink]);
  return null;
}
