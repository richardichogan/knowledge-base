import { useEffect } from 'react';
import { api, type EveningReflectionStatus } from './api';
import { VoiceLiveSession } from '../components/athena/voiceLive';
import { getVoiceVolume, MAX_VOICE_VOLUME } from '../components/athena/voiceVolume';
import { getDesktop } from '../types/desktop';
import { useAthenaReplies, type UnreadReply } from './athenaReplies';
import { completionAnnouncement, useJobUpdates, type JobUpdate } from './jobUpdates';

const SPOKEN_KEY = 'athena-desktop-spoken-updates';
const REFLECTION_KEY_PREFIX = 'athena-evening-reflection-invited-';
const CHECK_INTERVAL_MS = 30_000;
const ACTIVE_WITHIN_SECONDS = 120;
const WEEKDAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);

function localDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find(item => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function isReflectionTime(date: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find(item => item.type === type)?.value ?? '';
  return WEEKDAYS.has(part('weekday')) && Number(part('hour')) >= 17;
}

function spokenUpdates(): Set<string> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(SPOKEN_KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function rememberSpokenUpdates(ids: readonly string[]): void {
  const spoken = spokenUpdates();
  ids.forEach(id => spoken.add(id));
  try { window.localStorage.setItem(SPOKEN_KEY, JSON.stringify([...spoken].slice(-100))); }
  catch { /* The desktop process still prevents duplicate announcements across windows. */ }
}

function diaryIsClear(status: EveningReflectionStatus): boolean {
  const now = new Date();
  return status.date === localDateKey(now) && status.meetingInProgress === false && status.diaryMeetings !== null
    && status.diaryMeetings.every(meeting => {
      const start = Date.parse(meeting.start);
      const end = Date.parse(meeting.end);
      return Number.isFinite(start) && Number.isFinite(end) && start < end
        && (now.getTime() < start || now.getTime() >= end);
    });
}

/** Where clicking the "Athena updates" notification goes: the one finished item or reply, otherwise the chat. */
export function notificationPath(updates: readonly JobUpdate[], replies: readonly UnreadReply[]): string {
  if (updates.length === 1 && replies.length === 0) {
    try {
      const url = new URL(updates[0]!.url, window.location.origin);
      if (url.origin === window.location.origin) return `${url.pathname}${url.search}${url.hash}`;
    } catch { /* An unusable link opens the chat. */ }
  }
  if (updates.length === 0 && replies.length === 1) return `/chat?session=${encodeURIComponent(replies[0]!.sessionId)}`;
  return '/chat';
}

/** Athena never speaks while another program is using a microphone (a call). If that cannot be checked, she stays silent. */
async function microphoneBusy(): Promise<boolean> {
  const desktop = getDesktop();
  if (!desktop?.microphoneInUse) return true;
  try {
    return await desktop.microphoneInUse();
  } catch (error) {
    console.warn('[Athena microphone check]', error);
    return true;
  }
}

async function speakAsAthena(text: string): Promise<boolean> {
  const session = new VoiceLiveSession('speak', {}, getVoiceVolume() / MAX_VOICE_VOLUME);
  try {
    await session.start();
    const response = await api.getEveningReflectionStatus();
    if (!response.success || !diaryIsClear(response.data) || await microphoneBusy()) return false;
    await session.speakAndWait(text);
    return true;
  } finally {
    session.close();
  }
}

export function DesktopAnnouncements(): null {
  const updates = useJobUpdates();
  const replies = useAthenaReplies();

  useEffect(() => {
    let active = false;
    let cancelled = false;
    const check = async (): Promise<void> => {
      if (active || cancelled) return;
      const desktop = getDesktop();
      if (!desktop?.idleSeconds || !desktop.claimNotice || !desktop.notify) return;

      const now = new Date();
      const reflectionDue = isReflectionTime(now);
      const spoken = spokenUpdates();
      const unreadUpdates = updates.filter(update => !update.seen && !spoken.has(`job:${update.id}`));
      const unreadReplies = replies.unread.filter(reply => !spoken.has(`reply:${reply.turnId}`));
      if (!reflectionDue && unreadUpdates.length === 0 && unreadReplies.length === 0) return;

      active = true;
      try {
        if (await desktop.idleSeconds() > ACTIVE_WITHIN_SECONDS) return;
        if (cancelled) return;
        // Away mode: no notifications, spoken alerts or reflection prompt until he is back.
        // An unavailable status still allows the visual notification, as before.
        const statusResponse = await api.getEveningReflectionStatus().catch(() => null);
        if (cancelled) return;
        if (statusResponse?.success && statusResponse.data.away) return;
        const ids = [
          ...unreadUpdates.map(update => `job:${update.id}`),
          ...unreadReplies.map(reply => `reply:${reply.turnId}`),
        ];
        let hash = '';
        const message = completionAnnouncement(unreadUpdates, unreadReplies);
        if (ids.length) {
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ids.sort().join(',')));
          hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
          if (await desktop.claimNotice(`athena-visual:${hash}`)) {
            const notice = { title: 'Athena updates', body: message };
            const path = notificationPath(unreadUpdates, unreadReplies);
            // Desktop versions before 0.1.30 only accept chat links, so an item link falls back to chat.
            await desktop.notify({ ...notice, path })
              .catch(error => { if (path === '/chat') throw error; return desktop.notify!({ ...notice, path: '/chat' }); })
              .catch(error => { console.warn('[Athena background notification]', error); });
          }
        }
        if (!statusResponse?.success) throw new Error('Daily Insights status was unavailable.');
        const status = statusResponse.data;
        if (!status.dailyInsightsImported || status.plan === null || !diaryIsClear(status) || await microphoneBusy()) return;

        const reflectionKey = `${REFLECTION_KEY_PREFIX}${status.date}`;
        if (reflectionDue && window.localStorage.getItem(reflectionKey) !== '1') {
          if (!await desktop.claimNotice(`${reflectionKey}:${Math.floor(Date.now() / 120_000)}`)) return;
          await desktop.notify({
            title: 'Athena: end-of-day reflection',
            body: 'Your Daily Insights plan is ready. Click to begin a spoken reflection.',
            path: `/chat?reflectionDate=${encodeURIComponent(status.date)}`,
          }).catch(error => { console.warn('[Athena reflection notification]', error); });
          if (await speakAsAthena('Your end-of-day reflection is ready when you are. Click the Athena notification to begin.')) {
            try { window.localStorage.setItem(reflectionKey, '1'); } catch { /* The desktop process retains the claim. */ }
          }
          return;
        }

        if (ids.length === 0) return;
        const noticeKey = `athena-unread:${hash}:${Math.floor(Date.now() / 120_000)}`;
        if (!await desktop.claimNotice(noticeKey)) return;
        if (await speakAsAthena(message)) rememberSpokenUpdates(ids);
      } catch (error) {
        console.warn('[Athena desktop announcement]', error);
      } finally {
        active = false;
      }
    };

    void check();
    const interval = window.setInterval(() => { void check(); }, CHECK_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [updates, replies.unread]);

  return null;
}
