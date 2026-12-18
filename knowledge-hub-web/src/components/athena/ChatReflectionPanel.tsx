import React from 'react';
import { Button } from '@carbon/react';
import type { EveningReflectionStatus } from '../../services/api';
import type { ReflectionPhase } from '../../chat/sessionLaunch';

interface ChatReflectionPanelProps {
  phase: ReflectionPhase;
  transcript: string;
  status: EveningReflectionStatus | null;
  statusLoading: boolean;
  statusError: string | null;
  voiceMode: 'off' | 'connecting' | 'conversation' | 'dictation';
  /** The chat cannot accept the hand-over or summary request right now. */
  busy: boolean;
  hasUserMessage: boolean;
  onRetryStatus: () => void;
  onStart: () => void;
  onResumeRecording: () => void;
  onHandoff: () => void;
  onResumeConversation: () => void;
  onFinish: () => void;
}

export const ChatReflectionPanel: React.FC<ChatReflectionPanelProps> = ({
  phase, transcript, status, statusLoading, statusError, voiceMode, busy, hasUserMessage,
  onRetryStatus, onStart, onResumeRecording, onHandoff, onResumeConversation, onFinish,
}) => (
  <section className={`ai-reflection ai-reflection--${phase}`} aria-label="Evening reflection">
    <div className="ai-reflection__copy">
      <h2 className="ai-reflection__title">Evening reflection</h2>
      <p className="ai-reflection__description">
        Athena won’t respond during your opening brain dump. Choose “I’m done — let’s talk” when you’re ready.
        Tell her anything you want left out of the Think summary before you finish.
      </p>
    </div>
    {statusLoading && <p className="ai-reflection__status" role="status">Checking today’s Daily Insights and meeting status…</p>}
    {statusError !== null && (
      <div className="ai-reflection__error" role="alert">
        <span>Could not confirm today’s reflection details: {statusError}</span>
        <Button kind="ghost" size="sm" onClick={onRetryStatus}>Retry</Button>
      </div>
    )}
    {!statusLoading && status !== null && !status.dailyInsightsImported && (
      <p className="ai-reflection__status" role="status">No Daily Insights import is available for today, so Athena won’t start the reflection yet.</p>
    )}
    {!statusLoading && status !== null && status.meetingInProgress === null && (
      <div className="ai-reflection__error" role="alert">
        <span>Meeting status could not be confirmed. Retry when the Daily Insights diary is available.</span>
        <Button kind="ghost" size="sm" onClick={onRetryStatus}>Retry</Button>
      </div>
    )}
    {!statusLoading && status?.dailyInsightsImported && status.plan === null && (
      <div className="ai-reflection__error" role="alert">
        <span>The imported plan could not be read. Retry before starting the reflection.</span>
        <Button kind="ghost" size="sm" onClick={onRetryStatus}>Retry</Button>
      </div>
    )}
    {!statusLoading && status?.meetingInProgress === true && (
      <p className="ai-reflection__status" role="status">A meeting is in progress. The voice reflection will be available when it ends.</p>
    )}
    {!statusLoading && status?.dailyInsightsImported && status.plan !== null && status.meetingInProgress === false && (
      <>
        {phase === 'ready' && (
          <div className="ai-reflection__actions">
            <Button kind="primary" size="sm" className="ai-reflection__primary" onClick={onStart}>
              Start voice brain dump
            </Button>
          </div>
        )}
        {phase === 'dump' && (
          <>
            <p className="ai-reflection__status" role="status">Listening. Your transcript stays on this screen and won’t enter the chat or get a response until you hand it over.</p>
            <div className="ai-reflection__transcript" aria-live="polite">
              {transcript || 'Your transcript will appear here as you speak.'}
            </div>
            <div className="ai-reflection__actions">
              {voiceMode === 'off' && <Button kind="ghost" size="sm" onClick={onResumeRecording}>Resume recording</Button>}
              <Button kind="primary" size="sm" className="ai-reflection__primary" onClick={onHandoff}
                disabled={busy}>
                I’m done — let’s talk
              </Button>
            </div>
          </>
        )}
        {phase === 'conversation' && (
          <>
            <p className="ai-reflection__status" role="status">
              {voiceMode === 'conversation' ? 'Voice conversation is open. Athena will listen and reply aloud.' : 'Your reflection is saved in this chat. Resume voice when you’re ready.'}
            </p>
            <div className="ai-reflection__actions">
              {voiceMode !== 'conversation' && (
                <Button kind="primary" size="sm" className="ai-reflection__primary" onClick={onResumeConversation}>
                  Resume voice conversation
                </Button>
              )}
              <Button kind="ghost" size="sm" onClick={onFinish}
                disabled={busy || !hasUserMessage}>
                Finish reflection and create summary
              </Button>
            </div>
          </>
        )}
        {phase === 'finishing' && (
          <p className="ai-reflection__status" role="status">Athena is preparing your dated summary. Her reply will confirm whether it was saved.</p>
        )}
        {phase === 'complete' && (
          <p className="ai-reflection__status" role="status">The reflection conversation is finished. Review Athena’s reply below for the Think summary link or any reported saving issue.</p>
        )}
      </>
    )}
  </section>
);
