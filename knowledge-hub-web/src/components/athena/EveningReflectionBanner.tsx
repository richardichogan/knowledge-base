import React from 'react';
import { useOpenChatLink } from '../../chat/chatLinks';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';
import { isReflectionTime } from '../../services/DesktopAnnouncements';

const REFRESH_MS = 5 * 60_000;

/** Manual entry point to the evening reflection, shown from reflection time until today's reflection is saved; also offers the previous working day when it was missed. */
export const EveningReflectionBanner: React.FC = () => {
  const openChatLink = useOpenChatLink();
  const { data } = useQuery({
    queryKey: ['evening-reflection-status'],
    queryFn: async () => {
      const res = await api.getEveningReflectionStatus();
      return res.success ? res.data : null;
    },
    refetchInterval: REFRESH_MS,
    staleTime: REFRESH_MS,
  });

  if (!data || data.away || !isReflectionTime(new Date())) return null;
  const todayDue = data.reflectionNoteId === null;
  const missed = data.missedReflectionDate;
  if (!todayDue && missed === null) return null;
  const missedDay = missed === null ? ''
    : new Date(`${missed}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  const start = (date: string): void => { openChatLink(`/chat?reflectionDate=${encodeURIComponent(date)}`); };

  return (
    <div className="day-checkin-banner" role="region" aria-label="Evening reflection">
      <span className="day-checkin-banner__text">
        <strong>Evening reflection</strong> — {todayDue
          ? 'talk Athena through what came up today.'
          : `${missedDay}’s reflection wasn’t recorded.`}
      </span>
      <div className="day-checkin-banner__actions">
        {todayDue && <button type="button" className="day-checkin__btn day-checkin__btn--primary"
          onClick={() => { start(data.date); }}>Start reflection</button>}
        {missed !== null && <button type="button" className={`day-checkin__btn${todayDue ? '' : ' day-checkin__btn--primary'}`}
          onClick={() => { start(missed); }}>Catch up {missedDay}</button>}
      </div>
    </div>
  );
};
