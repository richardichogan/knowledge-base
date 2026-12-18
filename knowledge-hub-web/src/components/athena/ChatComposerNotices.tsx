import React from 'react';
import { Attachment, Close } from '@carbon/icons-react';
import { isChatImage } from './attachments';
import { ProjectOptions, type ProjectPickerItem } from '../ProjectOptions';

interface ChatComposerNoticesProps {
  /** The interrupted request for the displayed chat, or null when none should be offered. */
  interrupted: { canResend: boolean } | null;
  onResendInterrupted: () => void;
  onDismissInterrupted: () => void;
  uploadProgress: { filename: string; percent: number; startedAt?: number } | null;
  nowTick: number;
  pendingFile: File | null;
  pendingImagePreviewUrl: string | null;
  uploadProjectId: string;
  projectOptions: readonly ProjectPickerItem[];
  onUploadProjectChange: (projectId: string) => void;
  onDiscardPendingFile: () => void;
}

export const ChatComposerNotices: React.FC<ChatComposerNoticesProps> = ({
  interrupted, onResendInterrupted, onDismissInterrupted, uploadProgress, nowTick, pendingFile,
  pendingImagePreviewUrl, uploadProjectId, projectOptions, onUploadProjectChange, onDiscardPendingFile,
}) => (
  <>
    {interrupted !== null && (
      <div className="ai-interrupted" role="status">
        <span className="ai-interrupted__text">
          {interrupted.canResend
            ? 'I lost track of your last request. Check any requested changes before resending it.'
            : 'I can’t confirm the full request. Check what changed before entering it again.'}
        </span>
        <button type="button" className="ai-interrupted__btn" disabled={!interrupted.canResend} onClick={onResendInterrupted}>Resend</button>
        <button type="button" className="ai-interrupted__btn ai-interrupted__btn--quiet" onClick={onDismissInterrupted}>Dismiss</button>
      </div>
    )}
    {uploadProgress && (
      <div className="ai-upload-progress" role="status">
        <div className="ai-upload-progress-label">
          {uploadProgress.startedAt !== undefined
            ? `Reading the screenshot in detail (usually 15–30s) ${uploadProgress.filename}… ${Math.max(0, Math.round((nowTick - uploadProgress.startedAt) / 1000)).toString()}s`
            : `Uploading ${uploadProgress.filename}… ${uploadProgress.percent.toString()}%`}
        </div>
        <div className="ai-upload-progress-track">
          <div className="ai-upload-progress-fill" style={{ width: `${uploadProgress.startedAt !== undefined ? Math.min(90, (nowTick - uploadProgress.startedAt) / 300).toString() : uploadProgress.percent.toString()}%` }} />
        </div>
      </div>
    )}

    {pendingFile !== null && uploadProgress === null && (
      <div className={`ai-pending-file${isChatImage(pendingFile) ? ' ai-pending-file--image' : ''}`} role="status">
        {pendingImagePreviewUrl !== null && (
          <img
            className="ai-pending-file__preview"
            src={pendingImagePreviewUrl}
            alt="Pasted image preview"
          />
        )}
        {!isChatImage(pendingFile) && <Attachment size={16} className="ai-pending-file__icon" />}
        <span className="ai-pending-file__name">{pendingFile.name}</span>
        <span className="ai-pending-file__hint">
          {isChatImage(pendingFile) ? 'Ready — ask about the image or send to describe it' : 'Ready — type your question, then send'}
        </span>
        {!isChatImage(pendingFile) && <label className="ai-pending-file__project">
          <span className="ai-pending-file__project-label">Save to</span>
          <select
            className="ai-pending-file__project-select"
            value={uploadProjectId}
            onChange={(e) => { onUploadProjectChange(e.target.value); }}
            aria-label="Workstream for attached file"
          >
            <ProjectOptions projects={projectOptions} selected={uploadProjectId} />
          </select>
        </label>}
        <button
          type="button"
          className="ai-pending-file__remove"
          aria-label={`Remove ${pendingFile.name}`}
          onClick={onDiscardPendingFile}
        >
          <Close size={14} />
        </button>
      </div>
    )}
  </>
);
