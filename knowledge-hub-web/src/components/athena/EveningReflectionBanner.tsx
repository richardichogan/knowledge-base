import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';
import { isReflectionTime } from '../../services/DesktopAnnouncements';

const REFRESH_MS = 5 * 60_000;

/** Manual entry point to the evening reflection, shown from reflection time until today's reflection is saved. */
export const EveningReflectionBanner: React.FC = () => {
  const navigate = useNavigate();
  const { data } = useQuery({
    queryKey: ['evening-reflection-status'],
    queryFn: async () => {
      const res = await api.getEveningReflectionStatus();
      return res.success ? res.data : null;
    },
    refetchInterval: REFRESH_MS,
    staleTime: REFRESH_MS,
  });

  if (!data || data.reflectionNoteId !== null || !isReflectionTime(new Date())) return null;

  return (
    <div className="day-checkin-banner" role="region" aria-label="Evening reflection">
      <span className="day-checkin-banner__text">
        <strong>Evening reflection</strong> — talk Athena through what came up today.
      </span>
      <div className="day-checkin-banner__actions">
        <button type="button" className="day-checkin__btn day-checkin__btn--primary"
          onClick={() => { void navigate(`/chat?reflectionDate=${encodeURIComponent(data.date)}`); }}>Start reflection</button>
      </div>
    </div>
  );
};
