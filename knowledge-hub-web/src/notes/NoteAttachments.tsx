/**
 * notes/NoteAttachments.tsx — the Documents section of a Think note's properties panel.
 * Each attachment links to one Library record: uploads land in the note's workstream,
 * existing Library documents can be chosen, and detaching never deletes the document.
 */

import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { TextInput } from '@carbon/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type DocEntry, type NoteAttachment } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import { KhModal } from '../components/KhModal';

const ACCEPT = '.pdf,.docx,.pptx,.xlsx,.csv,.md,.markdown,.txt';
const PICKER_LIMIT = 50;

function formatSize(bytes: number | null): string | null {
  if (bytes === null || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function NoteAttachments({ noteId }: { noteId: string }): React.ReactElement {
  const qc = useQueryClient();
  const key = ['note-documents', noteId] as const;
  const query = useQuery({ queryKey: key, queryFn: async () => requireApiData(await api.getNoteAttachments(noteId)) });
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const store = (documents: NoteAttachment[]): void => { qc.setQueryData(key, documents); };

  const upload = async (file: File): Promise<void> => {
    setActionError(null);
    setUploadPercent(0);
    try {
      const saved = requireApiData(await api.uploadNoteAttachment(noteId, file, setUploadPercent));
      store(saved.documents);
      void qc.invalidateQueries({ queryKey: ['documents-library'] });
    } catch (err) {
      setActionError(`Could not attach ${file.name}: ${describeApiError(err)}`);
    } finally {
      setUploadPercent(null);
    }
  };

  const detach = async (doc: NoteAttachment): Promise<void> => {
    setActionError(null);
    setBusyId(doc.contentItemId);
    try {
      store(requireApiData(await api.detachNoteDocument(noteId, doc.contentItemId)).documents);
    } catch (err) {
      setActionError(`Could not detach ${doc.title}: ${describeApiError(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const documents = query.data ?? [];
  const uploading = uploadPercent !== null;

  return (
    <div className="notes-meta-section notes-attachments">
      {query.isPending && <p className="notes-github-help" role="status">Loading attached documents…</p>}
      {query.isError && (
        <p className="notes-github-error" role="alert">
          Attached documents could not be loaded: {describeApiError(query.error)}{' '}
          <button type="button" className="notes-attachment-inline-action" onClick={() => void query.refetch()}>Retry</button>
        </p>
      )}
      {query.isSuccess && documents.length === 0 && (
        <p className="notes-github-help">No documents attached. Attached documents stay in Documents and Athena can read them when they are relevant.</p>
      )}
      {documents.length > 0 && (
        <ul className="notes-attachments-list">
          {documents.map((doc) => {
            const size = formatSize(doc.sizeBytes);
            const meta = [doc.filename !== null && doc.filename !== doc.title ? doc.filename : null, size].filter(Boolean).join(' · ');
            return (
              <li key={doc.contentItemId} className="notes-attachment">
                {doc.openUrl
                  ? <a className="notes-attachment-title" href={doc.openUrl} target="_blank" rel="noreferrer" title="Open the original file">{doc.title}</a>
                  : <span className="notes-attachment-title">{doc.title}</span>}
                {meta && <span className="notes-attachment-meta">{meta}</span>}
                {doc.textState === 'partial' && (
                  <span className="notes-attachment-flag">Athena can read only the first 50,000 characters of this older upload. Upload it again to make the full text available.</span>
                )}
                {doc.textState === 'none' && (
                  <span className="notes-attachment-flag">No readable text is stored, so Athena cannot read this document.</span>
                )}
                <div className="notes-attachment-actions">
                  {doc.openUrl && <a className="notes-attachment-inline-action" href={doc.openUrl} target="_blank" rel="noreferrer">Open</a>}
                  <Link className="notes-attachment-inline-action" to={`/library?contentItemId=${doc.contentItemId}`}>View in Documents</Link>
                  <button type="button" className="notes-attachment-inline-action" disabled={busyId === doc.contentItemId}
                    title="Remove from this note. The document stays in Documents." onClick={() => void detach(doc)}>
                    {busyId === doc.contentItemId ? 'Detaching…' : 'Detach'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {uploading && <p className="notes-github-help" role="status">Uploading and reading the document… {uploadPercent}%</p>}
      {actionError && <p className="notes-github-error" role="alert">{actionError}</p>}
      <div className="notes-meta-gh-actions">
        <button type="button" className="notes-meta-gh-action notes-meta-gh-action--primary" disabled={uploading}
          onClick={() => fileInput.current?.click()}>
          {uploading ? 'Attaching…' : 'Attach file'}
        </button>
        <button type="button" className="notes-meta-gh-action" disabled={uploading} onClick={() => { setActionError(null); setPickerOpen(true); }}>
          Choose from Documents
        </button>
        <input ref={fileInput} type="file" accept={ACCEPT} hidden
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void upload(file); }} />
      </div>
      {pickerOpen && (
        <LibraryPicker noteId={noteId} attachedIds={new Set(documents.map((d) => d.contentItemId))}
          onAttached={(next) => { store(next); setPickerOpen(false); }} onClose={() => setPickerOpen(false)} />
      )}
    </div>
  );
}

function LibraryPicker({ noteId, attachedIds, onAttached, onClose }: {
  noteId: string;
  attachedIds: ReadonlySet<string>;
  onAttached: (documents: NoteAttachment[]) => void;
  onClose: () => void;
}): React.ReactElement {
  const library = useQuery({ queryKey: ['documents-library', 'attachable'], queryFn: async () => requireApiData(await api.getDocumentLibrary()) });
  const [search, setSearch] = useState('');
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const candidates = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (library.data ?? [])
      .filter((d): d is DocEntry & { contentItemId: string } => typeof d.contentItemId === 'string' && d.localPath === undefined && !attachedIds.has(d.contentItemId))
      .filter((d) => term === '' || `${d.title} ${d.path} ${d.sourceLabel}`.toLowerCase().includes(term));
  }, [library.data, search, attachedIds]);

  const attach = async (doc: DocEntry & { contentItemId: string }): Promise<void> => {
    setError(null);
    setAttachingId(doc.contentItemId);
    try {
      onAttached(requireApiData(await api.attachNoteDocument(noteId, doc.contentItemId)));
    } catch (err) {
      setError(`Could not attach ${doc.title}: ${describeApiError(err)}`);
      setAttachingId(null);
    }
  };

  return (
    <KhModal open passiveModal size="md" className="notes-attachment-picker" modalHeading="Attach a document" onRequestClose={onClose}>
      <TextInput id="note-attachment-search" labelText="Search Documents" placeholder="Title, file or source" value={search}
        onChange={(e) => setSearch(e.target.value)} disabled={library.isPending} />
      {library.isPending && <p className="notes-github-help" role="status">Loading Documents…</p>}
      {library.isError && (
        <p className="notes-github-error" role="alert">
          Documents could not be loaded: {describeApiError(library.error)}{' '}
          <button type="button" className="notes-attachment-inline-action" onClick={() => void library.refetch()}>Retry</button>
        </p>
      )}
      {error && <p className="notes-github-error" role="alert">{error}</p>}
      {library.isSuccess && candidates.length === 0 && (
        <p className="notes-github-help">{search.trim() ? 'No documents match that search.' : 'There are no other documents to attach.'}</p>
      )}
      {candidates.length > 0 && (
        <ul className="notes-attachment-picker-list">
          {candidates.slice(0, PICKER_LIMIT).map((doc) => (
            <li key={doc.contentItemId}>
              <button type="button" className="notes-attachment-picker-item" disabled={attachingId !== null} onClick={() => void attach(doc)}>
                <span className="notes-attachment-title">{doc.title}</span>
                <span className="notes-attachment-meta">{attachingId === doc.contentItemId ? 'Attaching…' : doc.sourceLabel}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {candidates.length > PICKER_LIMIT && (
        <p className="notes-github-help">Showing {PICKER_LIMIT} of {candidates.length} documents. Narrow the search to find others.</p>
      )}
    </KhModal>
  );
}
