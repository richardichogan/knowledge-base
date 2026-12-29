import React from 'react';
import { Checkmark, Copy, Document as DocumentIcon, Notebook } from '@carbon/icons-react';
import { ChatBubble } from './ChatBubble';
import { AthenaRibbon } from './AthenaRibbon';
import { AnswerText } from './AnswerText';
import { ChatImageCard } from './ChatImageCard';
import { DemoBookendsCard } from './DemoBookendsCard';
import { ReplyMeta } from './ReplyMeta';
import { UsedLine } from './UsedLine';
import { ReplyAlternates } from './ReplyAlternates';
import { NoteEditCard, NoteEditReceipt } from './NoteEditCard';
import { MapChangeCard } from './MapChangeCard';
import { DiagramChangeCard } from './DiagramChangeCard';
import { LocalFileWriteCard } from './LocalFileWriteCard';
import { RecordingActionCard } from './RecordingActionCard';
import { RememberedNotice } from './RememberedNotice';
import { MoveToThink } from './MoveToThink';
import { ReplyFeedback } from './ReplyFeedback';
import { renderAssistantMessage, wantsHtmlSource } from './renderReply';
import { PeopleMessageText } from '../../people/PeopleMessageText';
import { splitDemoBookends } from '../../../../knowledge-hub-backend/src/utils/demoBookends';
import { splitChatImages, type ChatImage } from '../../../../knowledge-hub-backend/src/utils/chatImages';
import type { AthenaPersona, ChatAlternate, ChatMessage, ModelChoiceApi, UsedSourceApi } from '../../types';

export type { ChatImage };

// Relative time for messages sent today, absolute date prefix otherwise —
// keeps the timeline scannable without seconds-level noise.
function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) return time;
  const datePart = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${datePart}, ${time}`;
}

interface ChatMessageViewProps {
  msg: ChatMessage;
  /** When this bubble's arrival animation started, or null when it should render settled. */
  arrivalAt: number | null;
  /** Athena is still writing this reply. */
  answering: boolean;
  /** The user request this reply answers. */
  userMessage: string;
  projectNameById: Map<string, string>;
  sessionId: string | null;
  activeProjectId: string;
  persona: AthenaPersona;
  excludedIds: Set<string> | null;
  modelChoices: ModelChoiceApi[];
  alternates: ChatAlternate[];
  /** Saved outputs open in the side panel here; otherwise they open the full Athena window. */
  outputsInPanel: boolean;
  continueInThink: boolean;
  isExporting: boolean;
  saving: boolean;
  saveDisabled: boolean;
  copied: boolean;
  /** Presence dock shown under the latest settled reply. */
  presence: React.ReactNode;
  onRevealComplete: () => void;
  onAddImageToNote: (image: ChatImage) => Promise<string>;
  onExcludeSource: (source: UsedSourceApi) => void;
  onIncludeSource: (sourceId: string) => void;
  onAlternateAdded: (alt: ChatAlternate) => void;
  onAlternateUsed: (messageId: string, content: string) => void;
  onOpenOutput: (id: string) => void;
  onExportSummary: () => void;
  onPositiveFeedback: () => void;
  onSave: () => void;
  onCopy: () => void;
}

export const ChatMessageView: React.FC<ChatMessageViewProps> = ({
  msg, arrivalAt, answering, userMessage, projectNameById, sessionId, activeProjectId, persona, excludedIds,
  modelChoices, alternates, outputsInPanel, continueInThink, isExporting, saving, saveDisabled, copied, presence,
  onRevealComplete, onAddImageToNote, onExcludeSource, onIncludeSource, onAlternateAdded, onAlternateUsed,
  onOpenOutput, onExportSummary, onPositiveFeedback, onSave, onCopy,
}) => (
  <ChatBubble role={msg.role} arrivalAt={arrivalAt}>
    {msg.role === 'assistant' && (
      <div className={`ai-reply-heading${answering ? ' ai-reply-heading--answering' : ''}`} aria-hidden="true">
        <span className="ai-reply-heading__mark">
          <AthenaRibbon size={20}
            mood={answering ? 'answering' : 'resting'}
            still={!answering} />
        </span>
        <span>{answering ? 'Athena · Answering' : 'Athena'}</span>
      </div>
    )}
    {msg.role === 'user' ? (
      <div className="ai-bubble-text" data-user-message-id={msg.id}><PeopleMessageText text={msg.content} /></div>
    ) : (() => {
      const { text: withImages, bookends } = splitDemoBookends(msg.content);
      const { text, images } = splitChatImages(withImages);
      const htmlSourceRequested = wantsHtmlSource(userMessage, text);
      return <>
        <AnswerText html={renderAssistantMessage(text, { projectNameById, htmlSourceRequested })}
          arrivalAt={arrivalAt}
          onComplete={onRevealComplete} />
        {images.map(image => <ChatImageCard key={image.id} image={image} onAddToNote={onAddImageToNote} />)}
        {bookends.map((b, n) => <DemoBookendsCard key={n} bookends={b} />)}
      </>;
    })()}
    {msg.role === 'assistant' && (
      <details className="ai-reply-details">
        <summary className="ai-reply-details__toggle">Response details</summary>
        <div className="ai-reply-references">
        <ReplyMeta persona={msg.persona} sources={msg.sources} />
        {msg.contextUsed !== undefined && sessionId !== null && (
          <UsedLine
            used={msg.contextUsed}
            excluded={excludedIds}
            onExclude={onExcludeSource}
            onInclude={onIncludeSource}
          />
        )}
        </div>
        {msg.id !== undefined && sessionId !== null && modelChoices.length > 0 && !/^(Error:|⏹️|⚠️)/.test(msg.content) && (
          <ReplyAlternates
            key={`${sessionId}:${msg.id}`}
            sessionId={sessionId}
            messageId={msg.id}
            alternates={alternates}
            models={modelChoices}
            renderContext={{ projectNameById, htmlSourceRequested: wantsHtmlSource(userMessage, msg.content) }}
            onAdded={onAlternateAdded}
            onUsed={onAlternateUsed}
          />
        )}
      </details>
    )}
    {msg.role === 'assistant' && (msg.noteEdits !== undefined && msg.noteEditsFor !== undefined
      ? <NoteEditCard edits={msg.noteEdits} noteId={msg.noteEditsFor} result={msg.noteEditResult} />
      : msg.noteEditResult && <NoteEditReceipt result={msg.noteEditResult} />)}
    {msg.role === 'assistant' && msg.mapChanges !== undefined && msg.mapChangesFor !== undefined && (
      <MapChangeCard changes={msg.mapChanges} mapId={msg.mapChangesFor} />
    )}
    {msg.role === 'assistant' && msg.diagramChanges?.map((proposal) => (
      <DiagramChangeCard key={`${proposal.diagramId}:${proposal.expectedRevision.toString()}`} proposal={proposal} />
    ))}
    {msg.role === 'assistant' && msg.localFileWrites !== undefined && (
      <LocalFileWriteCard writes={msg.localFileWrites} />
    )}
    {msg.role === 'assistant' && msg.recordingActions !== undefined && (
      <RecordingActionCard actions={msg.recordingActions} />
    )}
    {msg.role === 'assistant' && msg.outputsChanged !== undefined && (
      <div className="ai-output-chips">
        {msg.outputsChanged.map((o) => (
          <button
            key={`${o.id}-${o.version.toString()}`}
            type="button"
            className="ai-output-chip"
            onClick={() => { onOpenOutput(o.id); }}
            title={outputsInPanel ? 'Open in the Outputs panel' : 'Open this chat in the full Athena window, where Outputs are shown'}
          >
            <DocumentIcon size={14} aria-hidden="true" />
            {o.version > 1 ? 'Updated' : 'Saved'}: {o.title} · v{o.version}
            <span className="ai-output-chip__open">{outputsInPanel ? 'Open' : 'Open in Athena'}</span>
          </button>
        ))}
      </div>
    )}
    {msg.role === 'assistant' && msg.memoriesCreated !== undefined && <RememberedNotice memories={msg.memoriesCreated} />}
    {/* "Continue in Think" under the latest reply, where he is reading — always offered, never guessed. */}
    {msg.role === 'assistant' && continueInThink && sessionId !== null && !/^(Error:|⏹️|⚠️|📓)/.test(msg.content) && (
      <div className="ai-reply-think">
        <MoveToThink
          variant="inline"
          sessionId={sessionId}
          projectId={activeProjectId}
          disabled={isExporting}
          onExportSummary={onExportSummary}
        />
      </div>
    )}
    <div className="ai-bubble-footer">
      {msg.role === 'assistant' && !/^(Error:|⏹️|⚠️)/.test(msg.content) && (
        <ReplyFeedback reply={msg.content} persona={msg.persona ?? persona} sessionId={sessionId}
          onPositive={onPositiveFeedback} />
      )}
      <div className="ai-bubble-time" title={formatMessageTime(msg.timestamp)}>
        {formatMessageTime(msg.timestamp)}
      </div>
      {msg.role === 'assistant' && (
        <div className="ai-bubble-actions">
          <button
            type="button"
            className="ai-bubble-action-button"
            aria-label={saving ? 'Saving to Think' : 'Save response to Think'}
            title={saving ? 'Saving to Think…' : 'Save response to Think'}
            disabled={saveDisabled}
            onClick={onSave}
          >
            {saving ? <Checkmark size={14} aria-hidden="true" /> : <Notebook size={14} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="ai-bubble-action-button ai-bubble-copy-button"
            aria-label={copied ? 'Copied!' : 'Copy response'}
            title={copied ? 'Copied!' : 'Copy response'}
            onClick={onCopy}
          >
            {copied ? <Checkmark size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          </button>
        </div>
      )}
    </div>
    {msg.role === 'assistant' && presence}
  </ChatBubble>
);
