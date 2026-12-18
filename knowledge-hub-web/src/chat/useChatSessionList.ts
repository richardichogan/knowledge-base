import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import { stripContextPrefix } from './contextPrefix';
import type { ChatSessionSummary } from '../types';

/**
 * The chat history list shown in the standalone window's sidebar. The floating widget stays
 * compact rather than growing a sidebar, so the list only loads when `enabled`.
 */
export function useChatSessionList(enabled: boolean): {
  sessions: ChatSessionSummary[];
  refresh: () => void;
  patch: (id: string, patch: Partial<ChatSessionSummary>) => void;
  update: (id: string, patch: Partial<ChatSessionSummary>) => void;
  remove: (id: string) => void;
} {
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);

  const refresh = useCallback((): void => {
    if (!enabled) return;
    void api.listChatSessions().then((result) => {
      // Titles written before the context marker was kept out of them can
      // still start with "[Viewing …]"; strip it for display rather than
      // rewriting stored rows.
      if (result.success) {
        setSessions(result.data.sessions.map((session) => ({
          ...session,
          title: stripContextPrefix(session.title),
          preview: stripContextPrefix(session.preview),
        })));
      }
    }).catch(() => {
      // Non-fatal — sidebar just won't update until the next successful load.
    });
  }, [enabled]);

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = useCallback((id: string, changes: Partial<ChatSessionSummary>): void => {
    setSessions((prev) => {
      const next = prev.map((c) => (c.id === id ? { ...c, ...changes } : c));
      // Pinned chats sort first, then most recent — mirrors the backend order.
      return next.sort((x, y) => Number(y.pinned === true) - Number(x.pinned === true)
        || new Date(y.updatedAt).getTime() - new Date(x.updatedAt).getTime());
    });
  }, []);

  /** Changes a listed session in place, keeping the current order. */
  const update = useCallback((id: string, changes: Partial<ChatSessionSummary>): void => {
    setSessions((current) => current.map((session) => (session.id === id ? { ...session, ...changes } : session)));
  }, []);

  const remove = useCallback((id: string): void => {
    setSessions((prev) => prev.filter((s) => s.id !== id));
  }, []);

  return { sessions, refresh, patch, update, remove };
}
