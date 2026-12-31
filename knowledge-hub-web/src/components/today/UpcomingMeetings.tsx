import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type Project } from '../../services/api';
import { requireApiData, describeApiError } from '../../services/apiError';
import { alertDialog } from '../../services/appDialogs';
import { requiredPromptGuidance } from '../../services/promptGuidance';
import { MeetingPreparation } from '../MeetingPreparation';
import { useAthenaContext } from '../../context/AthenaContext';
import { MeetingPrepPanel, proactiveContext, useProactive } from './Proactive';

export const UpcomingMeetings: React.FC<{ projects: readonly Project[] }> = ({ projects }) => {
  const { setAthenaContext, setOverlayAthenaContext, openAthena, floatOpen } = useAthenaContext();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // From the start of today, so meetings that have already finished can be debriefed.
  const [range] = useState(() => { const now = new Date(); return {
    rangeStart: new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(), rangeEnd: new Date(now.getTime() + 7 * 86400000).toISOString(),
  }; });
  const meetings = useQuery({ queryKey: ['upcoming-meetings', range],
    queryFn: async () => requireApiData(await api.getTimeline({ source: 'graph-calendar', ...range, pageSize: 40, order: 'asc' })),
    staleTime: 60_000 });
  const all = (meetings.data?.items ?? []).filter(item => item.metadata?.isCancelled !== true).sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); }, 30_000);
    return () => { window.clearInterval(timer); };
  }, []);
  const finished = (item: typeof all[number]): boolean => {
    const end = typeof item.metadata?.end === 'string' ? Date.parse(item.metadata.end) : Number.NaN;
    return (Number.isFinite(end) ? end : Date.parse(item.publishedAt)) < now;
  };
  const earlier = all.filter(finished);
  const items = all.filter(item => !finished(item));
  const earlierIds = earlier.map(item => item.id);
  const outcomes = useQuery({ queryKey: ['meeting-outcomes', earlierIds], enabled: earlierIds.length > 0,
    queryFn: async () => requireApiData(await api.getMeetingOutcomes(earlierIds)), staleTime: 30_000 });
  const selected = all.find(item => item.id === selectedId);
  const selectedMeetingId = selected?.id;
  const selectedTitle = selected?.title;
  const proactive = useProactive();
  const prepDetail = proactive.data ? `\n\nMeeting prep from the Daily Briefing (ids usable with manage_proactive):\n${JSON.stringify(proactive.data.meetingPrep)}\n\n${proactiveContext(proactive.data)}` : '';
  const contextDetail = JSON.stringify({ items, earlierToday: earlier, recordedOutcomes: outcomes.data ?? null, selected, total: meetings.data?.total, unavailable: meetings.isError, loading: meetings.isPending });
  useEffect(() => {
    setAthenaContext({ type: selectedMeetingId ? 'calendar event' : 'today meetings', title: selectedTitle ?? 'Upcoming meetings',
      ...(selectedMeetingId ? { id: selectedMeetingId } : {}),
      detail: `Indexed calendar entries currently in view:\n${contextDetail}${prepDetail}` });
  }, [contextDetail, prepDetail, selectedMeetingId, selectedTitle, setAthenaContext]);
  const when = (iso: string): string => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // The debrief context is pinned above Today's own context while that conversation is open, so follow-up turns
  // (offering tasks after the note is saved) still know which meeting they belong to.
  const [debriefId, setDebriefId] = useState<string | null>(null);
  const debriefItem = all.find(item => item.id === debriefId);
  const debriefNoteId = debriefId ? outcomes.data?.[debriefId] ?? null : null;
  const debriefContext = debriefItem ? JSON.stringify({ meetingEventId: debriefItem.id, title: debriefItem.title, start: debriefItem.publishedAt,
    end: typeof debriefItem.metadata?.end === 'string' ? debriefItem.metadata.end : null,
    listedAttendees: Array.isArray(debriefItem.metadata?.attendees) ? debriefItem.metadata.attendees : [],
    calendarWorkstream: projects.some(project => project.id === debriefItem.projectContext) ? debriefItem.projectContext : null,
    outcomeNoteId: debriefNoteId, source: 'calendar entry' }) : null;
  const debriefTitle = debriefItem?.title;
  const debriefProject = debriefItem && projects.some(project => project.id === debriefItem.projectContext) ? debriefItem.projectContext : undefined;
  const chatWasOpen = useRef(false);
  const promptRequest = useRef(0);
  useEffect(() => () => { promptRequest.current += 1; }, []);
  useEffect(() => {
    if (debriefId === null) { chatWasOpen.current = false; return; }
    if (floatOpen) chatWasOpen.current = true;
    else if (chatWasOpen.current) setDebriefId(null);
  }, [debriefId, floatOpen]);
  useEffect(() => {
    if (debriefId === null || debriefContext === null) return;
    setOverlayAthenaContext({ type: 'meeting debrief', id: debriefId, title: debriefTitle ?? 'Meeting', ...(debriefProject ? { projectId: debriefProject } : {}), detail: debriefContext });
    return () => { setOverlayAthenaContext(null); };
  }, [debriefId, debriefContext, debriefTitle, debriefProject, setOverlayAthenaContext]);
  const recordOutcome = (item: typeof all[number]): void => {
    const projectId = projects.some(project => project.id === item.projectContext) ? item.projectContext : undefined;
    const request = ++promptRequest.current;
    void requiredPromptGuidance('meeting-record-outcome').then(prompt => {
      if (request !== promptRequest.current) return;
      setDebriefId(item.id);
      openAthena(prompt, {
        type: 'meeting debrief', id: item.id, title: item.title, ...(projectId ? { projectId } : {}),
        detail: JSON.stringify({ meetingEventId: item.id, title: item.title, start: item.publishedAt,
          end: typeof item.metadata?.end === 'string' ? item.metadata.end : null,
          listedAttendees: Array.isArray(item.metadata?.attendees) ? item.metadata.attendees : [], calendarWorkstream: projectId ?? null, outcomeNoteId: null,
          source: 'calendar entry' }),
      });
    }).catch((error: unknown) => {
      if (request === promptRequest.current) void alertDialog(`Could not prepare the Athena prompt: ${describeApiError(error)}`, { title: 'Record outcome failed', tone: 'danger' });
    });
  };
  return <section className="today-brief__meetings kh-work-context" aria-label="Upcoming meetings">
    <h2>Meeting preparation</h2>
    <MeetingPrepPanel />
    <h3>Earlier today</h3>
    <p>Meetings whose time has passed. Record what came out of one and Athena saves it as a Meeting note in Think, linked to the meeting.</p>
    {!meetings.isPending && !meetings.isError && !earlier.length && <p>No earlier meetings found in today's indexed calendar.</p>}
    {outcomes.isError && <p role="alert">{describeApiError(outcomes.error)} <button type="button" className="kh-btn-ghost" onClick={() => { void outcomes.refetch(); }}>Retry</button></p>}
    {earlier.map(item => {
      const noteId = outcomes.data?.[item.id];
      return <div className="kh-work-context__note" key={item.id}>
        <p>{item.title} <span className="kh-work-context__meta">{when(item.publishedAt)}</span></p>
        <div className="kh-work-context__actions">
          {noteId ? <Link to={`/think?noteId=${encodeURIComponent(noteId)}`}>Open recorded outcome</Link>
            : <button type="button" className="kh-btn-ghost" disabled={outcomes.isPending || outcomes.isError}
              onClick={() => { recordOutcome(item); }}>Record outcome</button>}
        </div>
      </div>;
    })}
    <h3>Calendar</h3>
    <p>Upcoming indexed calendar entries in the next seven days. Choose a meeting, then its workstream to prepare it in more depth.</p>
    {meetings.isPending && <p role="status">Reading calendar entries...</p>}
    {meetings.isError && <p role="alert">{describeApiError(meetings.error)} <button type="button" className="kh-btn-ghost" onClick={() => { void meetings.refetch(); }}>Retry calendar</button></p>}
    {!meetings.isPending && !meetings.isError && !items.length && <p>No upcoming entries found in the indexed calendar. This does not confirm that the calendar connection is current.</p>}
    {items.map(item => <details className="kh-work-context__note" key={item.id}
      onToggle={event => { if (event.currentTarget.open) setSelectedId(item.id); }}>
      <summary>{item.title} · {when(item.publishedAt)}</summary>
      <MeetingPreparation eventId={item.id} projects={projects}
        broadcastContext={selectedId === item.id}
        initialProjectId={projects.some(project => project.id === item.projectContext) ? item.projectContext : undefined} />
    </details>)}
    {(meetings.data?.total ?? 0) > 40 && <p className="kh-work-context__warning">Showing up to 40 indexed entries. Open Activity for other calendar records.</p>}
  </section>;
};
