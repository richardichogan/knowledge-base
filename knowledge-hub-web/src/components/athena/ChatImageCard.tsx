import React, { useEffect, useState } from 'react';
import { Download, DocumentAdd } from '@carbon/icons-react';
import { api } from '../../services/api';
import { ImageViewer } from '../ImageViewer';
import type { ChatImage } from '../../../../knowledge-hub-backend/src/utils/chatImages';

/** A picture Athena generated in a reply: shown in the chat, opened full size, downloaded or placed in a Think note. */
export function ChatImageCard({ image, onAddToNote }: {
  image: ChatImage;
  /** Creates the Think note and returns its id. */
  onAddToNote: (image: ChatImage) => Promise<string>;
}): React.JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [viewing, setViewing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [noteId, setNoteId] = useState<string | null>(null);
  const [noteError, setNoteError] = useState('');

  useEffect(() => {
    let disposed = false;
    let objectUrl: string | undefined;
    // Stored pictures are read through the signed-in API, never from a public address.
    void api.getImageFile(image.id).then(blob => {
      if (disposed) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {
      if (!disposed) setLoadError('The picture could not be loaded.');
    });
    return () => { disposed = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [image.id, attempt]);

  function download(): void {
    if (url === null) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = `${image.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'athena-image'}.png`;
    link.click();
  }

  async function addToNote(): Promise<void> {
    setAdding(true);
    setNoteError('');
    try {
      setNoteId(await onAddToNote(image));
    } catch (cause) {
      setNoteError(cause instanceof Error && cause.message !== '' ? cause.message : 'The picture could not be added to a note.');
    } finally {
      setAdding(false);
    }
  }

  return (
    <figure className="chat-image">
      {url !== null ? (
        <button type="button" className="chat-image__open" aria-label={`Open "${image.title}" full size`}
          onClick={() => { setViewing(true); }}>
          <img className="chat-image__picture" src={url} alt={image.title} />
        </button>
      ) : loadError !== '' ? (
        <div className="chat-image__placeholder chat-image__placeholder--error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="kh-btn-ghost chat-image__retry"
            onClick={() => { setLoadError(''); setAttempt(count => count + 1); }}>Try again</button>
        </div>
      ) : (
        <div className="chat-image__placeholder" role="status">Loading picture…</div>
      )}
      <figcaption className="chat-image__caption">{image.title}</figcaption>
      <div className="chat-image__actions">
        <button type="button" className="kh-btn-accent chat-image__action" disabled={url === null} onClick={download}>
          <Download size={16} aria-hidden="true" />
          Download
        </button>
        {noteId === null ? (
          <button type="button" className="kh-btn-ghost chat-image__action" disabled={adding}
            onClick={() => { void addToNote(); }}>
            <DocumentAdd size={16} aria-hidden="true" />
            {adding ? 'Adding…' : 'Add to a note'}
          </button>
        ) : (
          <span className="chat-image__added" role="status">
            Added to Think. <a href={`/think?noteId=${noteId}`}>Open the note</a>
          </span>
        )}
      </div>
      {noteError !== '' && <p className="chat-image__error" role="alert">{noteError}</p>}
      {viewing && <ImageViewer image={{ source: `/kb-images/${image.id}`, title: image.title }} onClose={() => { setViewing(false); }} />}
    </figure>
  );
}
