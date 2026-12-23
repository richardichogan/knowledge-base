/**
 * utils/morningBriefing.ts — the first time Athena is opened each day, she
 * opens on that day's morning briefing (a pinned chat) instead of the last
 * conversation.
 */
import { chatHref, requestChatLink } from '../chat/chatLinkRequests';

const SEEN_KEY = 'kh_briefing_seen_date';

export function briefingSeenToday(date: string): boolean {
  try { return window.localStorage.getItem(SEEN_KEY) === date; } catch { return true; }
}

export function markBriefingSeen(date: string): void {
  try { window.localStorage.setItem(SEEN_KEY, date); } catch { /* storage unavailable */ }
}

/** Opens the briefing chat: the floating chat on desktop, /chat on phones. */
export function openBriefingInAthena(sessionId: string): void {
  requestChatLink(chatHref({ session: sessionId }));
}
