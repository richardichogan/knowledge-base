/**
 * components/athena/RecordingActionCard.tsx — a recording start or stop Athena
 * proposed. Athena Desktop acts only when Confirm is clicked.
 */
import React, { useState } from 'react';
import type { RecordingAction } from '../../types';
import { desktopErrorMessage } from '../../types/desktop';
import { desktopRecording, readUsualSources, startWithUsualSources, useDesktopRecording } from '../../services/desktopRecording';

type Status = 'pending' | 'working' | 'done' | 'cancelled' | 'failed';

const Action: React.FC<{ action: RecordingAction }> = ({ action }) => {
  const recorder = desktopRecording();
  const state = useDesktopRecording();
  const [status, setStatus] = useState<Status>('pending');
  const [error, setError] = useState('');
  const usual = readUsualSources();
  const sources = usual === null ? 'Choose the sources once from Record in the script toolbar.'
    : [usual.camera && `Camera: ${usual.camera.label}${usual.microphone ? ` with ${usual.microphone.label}` : ''}`,
      ...usual.screens.map(s => `${s.role === 'slides' ? 'Slides' : s.role === 'teleprompter' ? 'Teleprompter' : 'Screen'}: ${s.label}`)]
      .filter(Boolean).join(' · ');
  const stale = action.action === 'start' ? state !== null && state.status !== 'idle' : state !== null && state.status === 'idle';

  async function confirm(): Promise<void> {
    if (recorder === null) return;
    setStatus('working');
    setError('');
    try {
      if (action.action === 'start') await startWithUsualSources(action.noteId, action.title);
      else await recorder.stop();
      setStatus('done');
    } catch (err) {
      setError(desktopErrorMessage(err));
      setStatus('failed');
    }
  }

  const heading = action.action === 'start' ? `Start recording “${action.title}”` : `Stop recording “${action.title}”`;
  return (
    <div className="note-edit-card note-edit-card--pending recording-action-card">
      <div className="note-edit-card__head">
        <span className="note-edit-card__title">{heading}</span>
        {status === 'done' && <span className="note-edit-card__done">{action.action === 'start' ? 'Recording' : 'Stopped and saved'}</span>}
        {status === 'cancelled' && <span className="note-edit-card__done">Cancelled</span>}
      </div>
      {action.reason !== '' && <p className="note-edit-card__summary">{action.reason}</p>}
      {action.action === 'start' && <p className="recording-action-card__sources">{sources}</p>}
      {recorder === null && <p className="note-edit-card__failed">Open an up-to-date Athena Desktop to record.</p>}
      {status === 'failed' && error !== '' && <p className="note-edit-card__failed" role="alert">{error}</p>}
      {recorder !== null && (status === 'pending' || status === 'failed' || status === 'working') && (
        stale && status !== 'working'
          ? <p className="recording-action-card__sources">{action.action === 'start' ? 'A recording is already running.' : 'Nothing is recording now.'}</p>
          : <div className="note-edit-card__actions">
            <button type="button" className="ai-feedback__action" disabled={status === 'working' || (action.action === 'start' && usual === null)}
              aria-busy={status === 'working'} onClick={() => { void confirm(); }}>
              {status === 'working' ? (action.action === 'start' ? 'Starting…' : 'Stopping…') : action.action === 'start' ? 'Start recording' : 'Stop recording'}
            </button>
            <button type="button" className="ai-feedback__action ai-feedback__action--quiet" disabled={status === 'working'}
              onClick={() => { setStatus('cancelled'); }}>Cancel</button>
          </div>
      )}
    </div>
  );
};

export const RecordingActionCard: React.FC<{ actions: RecordingAction[] }> = ({ actions }) => (
  <>{actions.map((a, i) => <Action key={`${a.action}-${i.toString()}`} action={a} />)}</>
);
