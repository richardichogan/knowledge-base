import React, { useEffect, useState } from 'react';
import { Recording, RecordingFilled, Renew } from '@carbon/icons-react';
import { desktopErrorMessage } from '../types/desktop';
import { desktopRecording, formatDuration, useDesktopRecording } from '../services/desktopRecording';
import { alertDialog } from '../services/appDialogs';
import { RecordingDialog } from '../notes/RecordingDialog';

/** Record from any page in Athena Desktop; recordings started here are not tied to a script. */
export function HeaderRecord(): React.ReactElement | null {
  const recorder = desktopRecording();
  const state = useDesktopRecording();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const live = state?.status === 'recording';
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => { setNow(Date.now()); }, 1000);
    return () => { window.clearInterval(timer); };
  }, [live]);
  if (recorder === null) return null;

  let button: React.ReactElement;
  if (state?.status === 'starting' || state?.status === 'stopping') {
    const label = state.status === 'starting' ? 'Starting recording…' : 'Saving recording…';
    button = <button type="button" className="kh-header__utility" title={label} aria-label={label} aria-busy disabled><Renew size={20} /></button>;
  } else if (live) {
    const elapsed = state.active?.startedAt ? formatDuration(now - state.active.startedAt) : '0:00';
    button = <button type="button" className="kh-header__utility kh-header__record--live"
      title={`Stop recording${state.active ? ` “${state.active.title}”` : ''}`} aria-label={`Stop recording, ${elapsed} recorded`}
      onClick={() => {
        void recorder.stop().catch((error: unknown) => { void alertDialog(desktopErrorMessage(error), { title: 'Recording', tone: 'danger' }); });
      }}><RecordingFilled size={20} /><span className="kh-header__record-time">{elapsed}</span></button>;
  } else {
    button = <button type="button" className="kh-header__utility" title="Record camera, screens and windows" aria-label="Record"
      onClick={() => { setOpen(true); }}><Recording size={20} /></button>;
  }
  return <>
    {button}
    {open && <RecordingDialog noteId={null} title="Recording" onClose={() => { setOpen(false); }} />}
  </>;
}
