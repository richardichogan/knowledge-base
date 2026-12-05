import { useEffect } from 'react';
import { api } from './api';
import { VoiceLiveSession } from '../components/athena/voiceLive';
import { getVoiceVolume, MAX_VOICE_VOLUME } from '../components/athena/voiceVolume';
import { getDesktop } from '../types/desktop';
import { useAthenaReplies } from './athenaReplies';
import { useJobUpdates } from './jobUpdates';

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

function isReflectionTime(date: Date): boolean {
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

async function speakAsAthena(text: string): Promise<void> {
  const session = new VoiceLiveSession('speak', {}, getVoiceVolume() / MAX_VOICE_VOLUME);
  try {
    await session.start();
    await session.speakAndWait(text);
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
        const statusResponse = await api.getEveningReflectionStatus();
        if (cancelled) return;
        if (!statusResponse.success) throw new Error('Daily Insights status was unavailable.');
        const status = statusResponse.data;
        if (!status.dailyInsightsImported || status.meetingInProgress === null || status.plan === null
          || status.date !== localDateKey(now)) return;
        const meetingInProgress = status.plan?.meetings.some(meeting => {
          const start = Date.parse(meeting.start);
          const end = Date.parse(meeting.end);
          return Number.isFinite(start) && Number.isFinite(end) && start <= now.getTime() && now.getTime() < end;
        }) ?? false;
        if (meetingInProgress) return;

        const reflectionKey = `${REFLECTION_KEY_PREFIX}${status.date}`;
        if (reflectionDue && window.localStorage.getItem(reflectionKey) !== '1') {
          if (!await desktop.claimNotice(reflectionKey)) return;
          try { window.localStorage.setItem(reflectionKey, '1'); } catch { /* The desktop process retains the claim. */ }
          await desktop.notify({
            title: 'Athena: end-of-day reflection',
            body: 'Your Daily Insights plan is ready. Click to begin a spoken reflection.',
            path: `/chat?reflectionDate=${encodeURIComponent(status.date)}`,
          }).catch(error => { console.warn('[Athena reflection notification]', error); });
          await speakAsAthena('Your end-of-day reflection is ready when you are. Click the Athena notification to begin.');
          return;
        }

        const items = [
          ...unreadUpdates.map(update => ({ id: `job:${update.id}`, kind: 'result' })),
          ...unreadReplies.map(reply => ({ id: `reply:${reply.turnId}`, kind: 'reply' })),
        ].slice(0, 5);
        if (items.length === 0) return;
        const noticeKey = `athena-unread:${items.map(item => item.id).sort().join(',')}`;
        if (!await desktop.claimNotice(noticeKey)) return;
        rememberSpokenUpdates(items.map(item => item.id));
        const resultCount = items.filter(item => item.kind === 'result').length;
        const replyCount = items.filter(item => item.kind === 'reply').length;
        const categories = [
          resultCount > 0 ? `${resultCount} unread background ${resultCount === 1 ? 'result' : 'results'}` : '',
          replyCount > 0 ? `${replyCount} unread ${replyCount === 1 ? 'reply' : 'replies'}` : '',
        ].filter(Boolean);
        const message = `Athena has ${categories.join(' and ')} ready. Open Athena to review them.`;
        await desktop.notify({
          title: 'Athena has finished work',
          body: 'Unread results are ready in Athena.',
          path: '/chat',
        }).catch(error => { console.warn('[Athena background notification]', error); });
        await speakAsAthena(message);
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
