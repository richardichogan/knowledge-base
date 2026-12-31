/**
 * notes/NoteEditor.tsx — BlockNote editor canvas with autosave, top bar,
 * bottom toolbar, right metadata panel, and GitHub push modal.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useCreateBlockNote } from '@blocknote/react';
import { useQueryClient } from '@tanstack/react-query';
import '@blocknote/mantine/style.css';
import { toPng } from 'html-to-image';
import { ImageViewer, type ImagePreview } from '../components/ImageViewer';
import { BlockNoteViewWrapper } from './BlockNoteViewWrapper';
import { DiagramSlashMenu } from './DiagramSlashMenu';
import { GitHubModal, GitHubConflictModal } from './GitHubModal';
import { ShareEmailModal } from '../components/ShareEmailModal';
import type { ShareEmailContent } from '../types/shareEmail';
import { setActiveBlockNoteEditor, getActiveBlockNoteEditor, setNoteActionBridge, setNoteReloadBridge, setWorkChatBridge, NoteActionNotReady } from '../utils/activeBlockNoteEditor';
import { EmailDraftFields, useWorkContent, WorkContentProperties } from './WorkContent';
import { DealStageProperties } from './DealStage';
import { TrashCan, ChevronDown, DocumentExport, DocumentImport, Idea, Renew, Image as ImageIcon, LogoGithub, Diagram, Code, Copy, Launch, PresentationFile, TextBold, TextItalic, ListChecked, ListBulleted, ListNumbered, Quotes } from '@carbon/icons-react';
import { SendToBuildDialog } from '../features/build/buildShared';
import { pushToGitHub } from './githubSync';
import { noteFilename } from './noteFilename';
import { saveNote, serialise, fromApiNote, importDemoPackage } from './noteStorage';
import { readDemoPackageZip } from './demoPackageZip';
import { DemoManifestContext } from './demoManifestContext';
import { isAxiosError } from 'axios';
import type { PartialBlock } from '@blocknote/core';
import { api } from '../services/api';
import { describeApiError } from '../services/apiError';
import { confirmDialog } from '../services/appDialogs';
import {
  AUTOSAVE_INTERVAL_MS,
  SAVED_BANNER_DURATION_MS,
  BLOCKNOTE_G100_THEME,
  UNTITLED_DOCUMENT,
  USE_CASE_TEMPLATE_HEADINGS,
  DELIVERABLE_BRIEF_HEADINGS,
  dealDeskTemplate,
} from './constants';
import type { ContentType } from './constants';
import type { NoteDocument, GitHubPublication } from './types';
import { useNoteTags, useSetNoteTags, useFlatTags } from '../hooks/useTaxonomy';
import { useNoteFilingContext } from './NoteTagFolders';
import { MetadataPanel, type MetadataPanelProps } from './MetadataPanel';
import { useHostedNoteEditor } from './NoteEditorHost';
import { useProjects } from '../hooks/useProjects';
import { editorSchema } from './editorSchema';
import { watchPasteForSource } from './pasteSource';
import { parseTranscript, transcriptToBlocks } from './transcriptPaste';
import { noteDraftIdentity } from '../services/auth';
import { captureNoteDraft, removeNoteDraftIfUnchanged, storeNoteDraft, type NoteDraft } from './noteDraftStorage';
import { NoteDraftReview } from './NoteDraftReview';
import { useIdentity } from '../identity';
import { ExtractionMarks } from './ExtractionMarks';
import { EntityLinkMenu } from './EntityLinkMenu';
import { LinkSuggestionBar } from './LinkSuggestionBar';
import { LiveNoteLinks } from './liveNoteLinks';
import type { NoteNameDecision, NoteNames } from './entityLinks';
import type { Transaction } from '@tiptap/pm/state';
import { inlineText, prepareEntityLinkExport } from './linkLabels';
import { DocumentHtmlView, DocumentViewToggle, type DocumentViewMode } from '../components/DocumentView';
import { DocumentReview } from '../components/DocumentReview';
import { applyReviewedNoteText } from '../utils/noteEditApplier';
import { runNoteAction } from '../utils/activeBlockNoteEditor';
import { PassageTagManager } from './PassageTagManager';
import { ScriptTools, type ScriptView } from './ScriptTools';
import { scriptMarkdown } from './scriptMarkdown';
import { BlogTools } from './BlogTools';
import { consumePassageNavigation, passageNavigationSnapshot, subscribePassageNavigation } from './passageNavigation';
import { prepareTaggedPaste } from './passageTags';
import { passageTagKeys } from './passageTagModel';
import { notifyPastedPassages } from '../utils/activeBlockNoteEditor';
import { ungroupScriptSections } from '../../../knowledge-hub-backend/src/utils/scriptSections';
import { preserveScriptSelection } from './scriptSectionSelection';
import { acquireEditorIdentities } from './noteEditorPresence';

interface NoteEditorProps {
  hideProperties?: boolean;
  externalBusy?: boolean;
  onBeforeViewChange?: () => Promise<void>;
  headerContent?: React.ReactNode;
  designPanel?: React.ReactNode;
  /** Side panel tab label for designPanel (defaults to "Design"). */
  designPanelLabel?: string;
  loading?: boolean;
  bodyContent?: React.ReactNode;
  /** Rendered after the note body in the editor view. */
  footerContent?: React.ReactNode;
  visualContent?: React.ReactNode;
  htmlViewEnabled?: boolean;
  actionContent?: React.ReactNode;
  onSaveReady?: (save: (() => Promise<boolean>) | null) => void;
  doc: NoteDocument;
  onSaved: (updated: NoteDocument) => void;
  onDelete?: (id: string) => void;
  /** Page command-bar element to render the note actions (Export, Push, Delete) into. */
  actionsSlot?: HTMLElement | null;
  /** "Canvas": open this note's canvas, or create one with the note as its first card. */
  onMapNote?: (noteId: string) => void;
  /** Open one of the note's canvases (listed in the Connections tab). */
  onOpenMap?: (mapId: string) => void;
  onCreateDiagram?: (noteId: string) => Promise<void>;
  onImport?: () => void;
  /** Opens a Script just created from an imported demo package. */
  onDemoPackageImported?: ((doc: NoteDocument) => void) | undefined;
  onRecovery?: () => void;
  onPresent?: (() => void) | undefined;
  onOpenDemo?: (() => Promise<void>) | undefined;
  onPlayback?: ((command: 'play' | 'pause') => Promise<void>) | undefined;
  onOpenVisuals?: (() => Promise<void>) | undefined;
  onStopPresenting?: (() => void) | undefined;
  onShowEditor?: (() => void) | undefined;
}

/** Renders `node` into `slot` via a portal when one is provided, otherwise in place. */
function portalInto(slot: HTMLElement | null | undefined, node: React.ReactNode): React.ReactNode {
  return slot ? createPortal(node, slot) : node;
}

function NoteActionGroup({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  const [expanded, setExpanded] = useState(false);
  const id = React.useId();
  return <li className="notes-action-group" role="none">
    <button type="button" className="kb-menu__item notes-action-group__toggle" role="menuitem"
      aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      onClick={() => { setExpanded(value => !value); }}>
      <span>{label}</span><ChevronDown size={16} className="notes-action-group__chevron" />
    </button>
    {expanded && <ul id={id} className="notes-action-group__items" role="group" aria-label={label}>
      {children}
    </ul>}
  </li>;
}

function navigateNoteActions(event: React.KeyboardEvent<HTMLUListElement>): void {
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const index = buttons.indexOf(target);
  if (index < 0) return;
  let next: HTMLButtonElement | undefined;
  if (event.key === 'ArrowDown') next = buttons[(index + 1) % buttons.length];
  if (event.key === 'ArrowUp') next = buttons[(index - 1 + buttons.length) % buttons.length];
  if (event.key === 'Home') next = buttons[0];
  if (event.key === 'End') next = buttons.at(-1);
  if (next) { event.preventDefault(); next.focus(); }
  if (event.key === 'ArrowRight' && target.hasAttribute('aria-expanded')) {
    event.preventDefault();
    if (target.getAttribute('aria-expanded') === 'false') target.click();
    else buttons[index + 1]?.focus();
  }
  if (event.key === 'ArrowLeft') {
    const toggle = target.closest('.notes-action-group')?.querySelector<HTMLButtonElement>('.notes-action-group__toggle');
    if (toggle?.getAttribute('aria-expanded') === 'true') {
      event.preventDefault();
      toggle.click();
      toggle.focus();
    }
  }
}

function extractTitle(blocks: { type: string; content?: unknown }[]): string {
  for (const block of blocks) {
    if (block.type === 'heading') {
      const content = block.content;
      if (Array.isArray(content)) {
        const text = inlineText(content);
        if (text.trim() !== '') return text.trim();
      }
    }
  }
  return UNTITLED_DOCUMENT;
}

function extractPlainText(blocks: { type: string; content?: unknown; children?: unknown[] }[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (Array.isArray(block.content)) {
      const text = inlineText(block.content);
      if (text.trim()) parts.push(text.trim());
    }
    if (Array.isArray(block.children)) {
      parts.push(extractPlainText(block.children as typeof blocks));
    }
  }
  return parts.join(' ');
}

/** Detects whether pasted plain text looks like source code rather than prose. */
function detectPastedCode(text: string): { isCode: boolean; language: string; formatted: string } {
  const trimmed = text.trim();

  // Valid JSON → pretty-print it
  if (/^[[{]/.test(trimmed)) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return { isCode: true, language: 'json', formatted: JSON.stringify(parsed, null, 2) };
    } catch { /* fall through to heuristics */ }
  }

  // Obvious signatures
  if (/^<\?xml/i.test(trimmed)) return { isCode: true, language: 'xml', formatted: trimmed };
  if (/^#!\s*\/(usr\/)?bin\//.test(trimmed)) return { isCode: true, language: 'shellscript', formatted: trimmed };
  if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\s/i.test(trimmed) && /;\s*$/m.test(trimmed)) {
    return { isCode: true, language: 'sql', formatted: trimmed };
  }

  // General heuristic: multi-line + indentation + high code-punctuation density
  const lines = trimmed.split('\n');
  if (lines.length >= 3) {
    const indented = lines.filter((l) => /^(\s{2,}|\t)/.test(l)).length;
    const punct = (trimmed.match(/[{}();=<>[\]]|=>|::|->/g) ?? []).length;
    const punctDensity = punct / trimmed.length;
    if (indented / lines.length >= 0.3 && punctDensity >= 0.02) {
      let language = 'text';
      if (/\b(function|const|let|=>|import\s.+from)\b/.test(trimmed)) language = 'typescript';
      else if (/\b(def |import |print\()/.test(trimmed)) language = 'python';
      else if (/^[\w-]+:\s/m.test(trimmed) && !/[{;]/.test(trimmed)) language = 'yaml';
      return { isCode: true, language, formatted: trimmed };
    }
  }

  return { isCode: false, language: 'text', formatted: text };
}

export const NoteEditor: React.FC<NoteEditorProps> = ({ doc, onSaved, onDelete, actionsSlot, onMapNote, onOpenMap, onCreateDiagram, onImport, onDemoPackageImported, onRecovery, onPresent, onPlayback, onOpenDemo, onOpenVisuals, onStopPresenting, onShowEditor, hideProperties = false, externalBusy = false, onBeforeViewChange, headerContent, designPanel, designPanelLabel, loading = false, bodyContent, footerContent, visualContent, htmlViewEnabled = true, actionContent, onSaveReady }) => {
  const queryClient = useQueryClient();
  const [contentType, setContentType] = useState<ContentType>(doc.contentType);
  // Saves return the note without its manifest; it never changes after import, so keep the one this note opened with.
  const [demoManifest, setDemoManifest] = useState(doc.demoManifest ?? null);
  if (doc.demoManifest && doc.demoManifest !== demoManifest) setDemoManifest(doc.demoManifest);
  const [documentView, setDocumentView] = useState<DocumentViewMode>('md');
  const [reviewPending, setReviewPending] = useState(false);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const usesDesignVisual = visualContent !== undefined;
  const supportsHtmlView = htmlViewEnabled && (usesDesignVisual || contentType === 'spec' || contentType === 'use-case');
  const showingHtml = supportsHtmlView && documentView === 'html';
  const [imagePreview, setImagePreview] = useState<ImagePreview | null>(null);
  const [projectId, setProjectId] = useState(doc.projectId ?? '');
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [emailContent, setEmailContent] = useState<ShareEmailContent | null>(null);
  const [buildDialogOpen, setBuildDialogOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [copying, setCopying] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroll = editorScrollRef.current;
    if (!scroll || typeof scroll.animate !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const fade = scroll.animate(
      [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: 400, easing: 'cubic-bezier(0, 0, 0.38, 0.9)' },
    );
    return () => { fade.cancel(); };
  }, [doc.id]);

  // Taxonomy tags for this note
  const { data: noteTagObjects = [] } = useNoteTags(doc.id);
  const setNoteTagsMutation = useSetNoteTags(doc.id);
  useNoteFilingContext(doc.id);
  const taxonomyTagIds = noteTagObjects.map((t) => t.id);
  const flatTags = useFlatTags();
  const { data: projects = [] } = useProjects();
  const [notification, setNotification] = useState<{ kind: 'success' | 'error'; msg: string } | null>(null);
  const passageRequest = useSyncExternalStore(subscribePassageNavigation, passageNavigationSnapshot);
  const passageError = useCallback((msg: string) => { setNotification({ kind: 'error', msg }); }, [setNotification]);
  const [githubPath, setGithubPath] = useState<string | undefined>(doc.githubPath);
  const [publication, setPublication] = useState<GitHubPublication | null>(null);
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubError, setGithubError] = useState('');
  const [githubReview, setGithubReview] = useState<{ sha: string | null; markdown: string | null; think: string } | null>(null);

  const savedDocRef = useRef<NoteDocument>(doc);
  const [savedTitle, setSavedTitle] = useState(doc.title);
  const contentTypeRef = useRef<ContentType>(doc.contentType);
  const projectIdRef = useRef(doc.projectId ?? '');
  const githubPathRef = useRef<string | undefined>(doc.githubPath);
  const onSavedRef = useRef<(updated: NoteDocument) => void>(onSaved);
  const workEnabled = contentType === 'deliverable-brief' || contentType === 'email-draft';
  const workSaveNote = useRef<() => Promise<boolean>>(async () => false);
  const work = useWorkContent(doc.id, workEnabled, () => workSaveNote.current());
  const workPendingRef = useRef(false);
  const reloadWork = work.reload;
  const workMetadataSave = useRef(work.saveMetadata);
  useLayoutEffect(() => {
    workPendingRef.current = workEnabled && (work.dirty || work.busy || work.recoveryConflict);
    workMetadataSave.current = work.saveMetadata;
  }, [workEnabled, work.dirty, work.busy, work.recoveryConflict, work.saveMetadata]);

  useEffect(() => { contentTypeRef.current = contentType; }, [contentType]);
  useEffect(() => { projectIdRef.current = projectId; }, [projectId]);
  useEffect(() => { githubPathRef.current = githubPath; }, [githubPath]);
  useEffect(() => { onSavedRef.current = onSaved; }, [onSaved]);
  const refreshPublication = useCallback(async (check = false): Promise<void> => {
    try {
      const result = await api.getNoteGitHub(doc.id, check);
      if (!result.success) throw new Error(result.error.message);
      if (!mountedRef.current) return;
      setPublication(result.data);
      if (check) setGithubError('');
      if (result.data) {
        githubPathRef.current = result.data.path;
        setGithubPath(result.data.path);
      }
    } catch (err) {
      console.error('[NoteEditor] GitHub status failed:', err);
      if (mountedRef.current) setGithubError(err instanceof Error ? err.message : 'Could not check GitHub.');
    }
  }, [doc.id]);
  useEffect(() => {
    // Refresh external GitHub publication status on mount and on the polling interval.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshPublication(true);
    let ticks = 0;
    const timer = setInterval(() => { ticks++; void refreshPublication(ticks % 4 === 0); }, 15_000);
    return () => { clearInterval(timer); };
  }, [refreshPublication]);

  let parsedInitial: object[] | undefined;
  try {
    const parsed = JSON.parse(doc.contentJson) as unknown;
    parsedInitial = Array.isArray(parsed) && parsed.length > 0 ? (parsed as object[]) : undefined;
  } catch {
    parsedInitial = undefined;
  }

  const editor = useCreateBlockNote(
    {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      initialContent: parsedInitial as any,
      schema: editorSchema,
      pasteHandler: ({ event, editor: ed, defaultPasteHandler }) => {
        const plain = event.clipboardData?.getData('text/plain');
        const html = event.clipboardData?.getData('text/html');
        watchPasteForSource(ed, plain ?? '', html ?? '');
        setTimeout(() => { uploadInlineImagesRef.current(); }, 0);
        const blockNoteHtml = event.clipboardData?.getData('blocknote/html');
        const tagged = prepareTaggedPaste(blockNoteHtml || html || '', ed.document);
        if (tagged) {
          ed.pasteHTML(tagged.html, Boolean(blockNoteHtml));
          queueMicrotask(() => { notifyPastedPassages(doc.id, tagged.followUpIds); });
          return true;
        }
        // Teams transcripts: the HTML flavour flattens into one paragraph, so
        // rebuild one block per speaker turn from the plain-text flavour.
        if (plain) {
          const transcript = parseTranscript(plain);
          if (transcript !== null) {
            const cursorBlock = ed.getTextCursorPosition().block;
            const blocks = transcriptToBlocks(transcript);
            const cursorIsEmpty = !Array.isArray(cursorBlock.content) || cursorBlock.content.length === 0;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            if (cursorIsEmpty) ed.replaceBlocks([cursorBlock], blocks as any);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            else ed.insertBlocks(blocks as any, cursorBlock, 'after');
            return true;
          }
        }
        // Only intercept plain-text pastes (no rich HTML source)
        if (plain && !html) {
          const cursorBlock = ed.getTextCursorPosition().block;
          // Pasting inside an existing code block: insert raw text unchanged
          if (cursorBlock.type === 'codeBlock') {
            ed.insertInlineContent([plain]);
            return true;
          }
          const detected = detectPastedCode(plain);
          if (detected.isCode) {
            ed.insertBlocks(
              [{ type: 'codeBlock', props: { language: detected.language }, content: detected.formatted }],
              cursorBlock,
              'after',
            );
            return true;
          }
        }
        return defaultPasteHandler();
      },
      uploadFile: async (file: File): Promise<string> => {
        // Upload to Azure Blob Storage via the dedicated /api/images endpoint and
        // use the returned (small) SAS URL — do NOT inline images as base64 data
        // URLs, since that bloats contentJson past the backend's 25MB body limit
        // and causes note saves to fail with a 413.
        try {
          const result = await api.uploadImage(file);
          if (!result.success) {
            throw new Error(result.error.message);
          }
          return result.data.blobUrl;
        } catch (err) {
          setNotification({
            kind: 'error',
            msg: err instanceof Error ? `Image upload failed: ${err.message}` : 'Image upload failed',
          });
          setTimeout(() => { setNotification(null); }, SAVED_BANNER_DURATION_MS * 2);
          throw err;
        }
      },
    },
    [doc.id],
  );

  const editorRef = useRef(editor);
  const historyBusyRef = useRef(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  // Each note opens in Write view.
  const [scriptViewState, setScriptViewState] = useState<{ noteId: string; view: ScriptView }>({ noteId: doc.id, view: 'write' });
  const scriptView: ScriptView = scriptViewState.noteId === doc.id ? scriptViewState.view : 'write';
  const setScriptView = (view: ScriptView): void => { setScriptViewState({ noteId: doc.id, view }); };
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const suppressChangesRef = useRef(false);
  const [links] = useState(() => new LiveNoteLinks(editor, doc.id, doc.namedLinkVersion === 1));
  useEffect(() => {
    if (!links.live) return;
    const track = ({ transaction }: { transaction: Transaction }): void => links.track(transaction, suppressChangesRef.current);
    editor._tiptapEditor.on('transaction', track);
    return () => { editor._tiptapEditor.off('transaction', track); };
  }, [editor, links]);
  const restoredBodyRef = useRef<string | null>(null);
  const conflictRef = useRef(false);
  const [saveConflict, setSaveConflict] = useState(false);
  const mountedRef = useRef(true);
  const acceptSavedDocument = useCallback((saved: NoteDocument): void => {
    savedDocRef.current = saved;
    if (mountedRef.current) setSavedTitle(saved.title);
  }, []);
  const [draftIdentity] = useState(() => noteDraftIdentity.get());
  const recoverySnapshot = useSyncExternalStore(noteDraftIdentity.subscribe, noteDraftIdentity.snapshot);
  const [draftEpoch] = useState<string | null>(() => {
    try { return noteDraftIdentity.epoch(); } catch { return null; }
  });
  const [draftId] = useState(() => crypto.randomUUID());
  const [presenceReady, setPresenceReady] = useState(false);
  const presenceReadyRef = useRef(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const localDraftRef = useRef<{ draft: NoteDraft; raw: string } | null>(null);
  useEffect(() => { editorRef.current = editor; }, [editor]);

  // Rich pastes (PowerPoint, Word, web pages) carry images as inline data:
  // URLs, bypassing uploadFile. Upload them so they are stored and get the
  // vision analysis Athena reads; existing inline images convert on open.
  const inlineUploadsRef = useRef(new Set<string>());
  const uploadInlineImages = useCallback((): void => {
    const visit = (blocks: readonly unknown[]): void => {
      for (const raw of blocks) {
        const block = raw as { id: string; type: string; props?: { url?: unknown }; children?: unknown[] };
        const url = block.props?.url;
        if (block.type === 'image' && typeof url === 'string' && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(url)
          && !inlineUploadsRef.current.has(block.id)) {
          inlineUploadsRef.current.add(block.id);
          void (async (): Promise<void> => {
            try {
              const blob = await (await fetch(url)).blob();
              const result = await api.uploadImage(new File([blob], 'pasted-image', { type: blob.type }));
              if (!result.success) throw new Error(result.error.message);
              const current = editor.getBlock(block.id) as { props?: { url?: unknown } } | undefined;
              if (current?.props?.url !== url) return;
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              editor.updateBlock(block.id, { props: { url: result.data.blobUrl } } as any);
            } catch (err) {
              setNotification({ kind: 'error', msg: err instanceof Error ? `Image upload failed: ${err.message}` : 'Image upload failed' });
              setTimeout(() => { setNotification(null); }, SAVED_BANNER_DURATION_MS * 2);
            } finally {
              inlineUploadsRef.current.delete(block.id);
            }
          })();
        }
        if (Array.isArray(block.children)) visit(block.children);
      }
    };
    visit(editor.document);
  }, [editor]);
  const uploadInlineImagesRef = useRef(uploadInlineImages);
  useEffect(() => { uploadInlineImagesRef.current = uploadInlineImages; }, [uploadInlineImages]);
  useEffect(() => { uploadInlineImages(); }, [uploadInlineImages]);

  /**
   * Seeds the use-case heading skeleton when the note is switched to the
   * "Use case" type. Only fires on an effectively empty note so switching the
   * type on existing prose never clobbers what's already written.
   */
  const applyUseCaseTemplate = useCallback((): void => {
    const blocks = editor.document;
    const hasContent = blocks.some((b) => {
      const content = (b as { content?: unknown }).content;
      if (!Array.isArray(content)) return true;
      return content.some((span) => typeof (span as { text?: unknown }).text === 'string' && (span as { text: string }).text.trim() !== '');
    });
    if (hasContent) return;

    const template = [
      // The editor derives the note title from its first heading. Keep a
      // dedicated H1 before the section skeleton; otherwise the first section
      // ("Summary") silently becomes the note title on autosave.
      { type: 'heading' as const, props: { level: 1 as const }, content: doc.title },
      { type: 'paragraph' as const, content: '' },
      ...USE_CASE_TEMPLATE_HEADINGS.flatMap((heading) => ([
        { type: 'heading' as const, props: { level: 2 as const }, content: heading },
        { type: 'paragraph' as const, content: '' },
      ])),
    ];
    const last = blocks[blocks.length - 1];
    if (last === undefined) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    editor.insertBlocks(template as any, last, 'before');
    isDirtyRef.current = true;
  }, [editor]);

  // Register as the "active" BlockNote editor so the global right-click menu
  // can read table/text selections directly from the editor (native
  // window.getSelection() doesn't reflect ProseMirror table cell selections).
  useEffect(() => {
    if (bodyContent !== undefined) return;
    setActiveBlockNoteEditor(editor, doc.id, contentType === 'script');
    return () => { setActiveBlockNoteEditor(null); };
  }, [editor, doc.id, contentType, bodyContent]);

  useEffect(() => {
    let active = true;
    if (contentType !== 'script' && !historyBusy && !externalBusy) {
      queueMicrotask(() => {
        if (!active) return;
        const current = editor.document;
        if (!current.some(block => block.type === 'heading' && block.props.scriptSection)) return;
        try {
          const ordinary = ungroupScriptSections(current).map(block =>
            block.type === 'heading' ? { ...block, props: { ...block.props, scriptSection: false } } : block);
          editor.transact(transaction => { preserveScriptSelection(transaction, () => { editor.replaceBlocks(current, ordinary); }); });
        } catch (error) {
          setNotification({ kind: 'error', msg: error instanceof Error ? error.message : 'Could not restore the ordinary note layout.' });
        }
      });
    }
    return () => { active = false; };
  }, [editor, contentType, historyBusy, externalBusy]);

  const isDirtyRef = useRef(false);
  // Set when Athena's applied changes are waiting to be saved, so the save is attributed to her.
  const athenaChangePendingRef = useRef(false);

  // Formatting toolbar — tracks the block type / inline styles at the cursor so
  // the bottom toolbar buttons can toggle formatting and show their active state.
  interface ToolbarState {
    blockType: string;
    level?: number;
    bold: boolean;
    italic: boolean;
  }
  const [toolbarState, setToolbarState] = useState<ToolbarState>({ blockType: 'paragraph', bold: false, italic: false });

  const updateToolbarState = useCallback(() => {
    const ed = editorRef.current;
    const block = ed.getTextCursorPosition().block;
    const styles = ed.getActiveStyles();
    const level = (block.props as { level?: number }).level;
    setToolbarState({
      blockType: block.type,
      ...(level !== undefined && { level }),
      bold: Boolean(styles.bold),
      italic: Boolean(styles.italic),
    });
  }, []);

  const toggleHeading = useCallback((level: 1 | 2): void => {
    const ed = editorRef.current;
    const block = ed.getTextCursorPosition().block;
    const isActive = block.type === 'heading' && (block.props as { level?: number }).level === level;
    ed.updateBlock(block, isActive ? { type: 'paragraph' } : { type: 'heading', props: { level } });
    ed.focus();
    updateToolbarState();
    // Editor commands must synchronously mark the recovery draft dirty.
    // eslint-disable-next-line react-hooks/immutability
    isDirtyRef.current = true;
  }, [updateToolbarState]);

  const toggleBlockType = useCallback((type: 'bulletListItem' | 'numberedListItem' | 'checkListItem' | 'codeBlock' | 'quote'): void => {
    const ed = editorRef.current;
    const block = ed.getTextCursorPosition().block;
    const isActive = block.type === type;
    ed.updateBlock(block, isActive ? { type: 'paragraph' } : { type });
    ed.focus();
    updateToolbarState();
    // Editor commands must synchronously mark the recovery draft dirty.
    // eslint-disable-next-line react-hooks/immutability
    isDirtyRef.current = true;
  }, [updateToolbarState]);

  const toggleInlineStyle = useCallback((style: 'bold' | 'italic'): void => {
    const ed = editorRef.current;
    ed.toggleStyles({ [style]: true });
    ed.focus();
    updateToolbarState();
    // Editor commands must synchronously mark the recovery draft dirty.
    // eslint-disable-next-line react-hooks/immutability
    isDirtyRef.current = true;
  }, [updateToolbarState]);

  // Word count + reading time + block count
  const [wordCount, setWordCount] = useState(0);
  const [blockCount, setBlockCount] = useState(0);
  const readingTime = Math.max(1, Math.round(wordCount / 200));

  const updateStats = useCallback(() => {
    const blocks = editorRef.current.document as { type: string; content?: unknown; children?: unknown[] }[];
    const text = extractPlainText(blocks);
    const wc = text.split(/\s+/).filter(Boolean).length;
    setWordCount(wc);
    setBlockCount(blocks.length);
  }, []);

  const saveInFlightRef = useRef<Promise<boolean> | null>(null);
  const liveDocument = useCallback((): NoteDocument => {
    const { projectId: _project, githubPath: _path, ...saved } = savedDocRef.current;
    return {
      ...saved,
      title: extractTitle(editorRef.current.document) === UNTITLED_DOCUMENT ? saved.title : extractTitle(editorRef.current.document),
      contentJson: JSON.stringify(editorRef.current.document),
      contentType: contentTypeRef.current,
      ...(projectIdRef.current !== '' && { projectId: projectIdRef.current }),
      ...(githubPathRef.current !== undefined && { githubPath: githubPathRef.current }),
    };
  }, []);

  const persistDraft = useCallback((): void => {
    try {
      if (draftIdentity === null || noteDraftIdentity.get() !== draftIdentity) throw new Error('Your original signed-in identity is required for local draft recovery.');
      if (draftEpoch === null || noteDraftIdentity.epoch() !== draftEpoch) throw new Error('This editor\'s recovery session ended or device storage is unavailable. Copy your writing before reopening it.');
      const draft = captureNoteDraft(draftIdentity, draftId, liveDocument());
      localDraftRef.current = { draft, raw: storeNoteDraft(localStorage, draft) };
      if (noteDraftIdentity.epoch() !== draftEpoch) {
        removeNoteDraftIfUnchanged(localStorage, draft, localDraftRef.current.raw);
        throw new Error('Sign-out ended this recovery session; its local copy was removed.');
      }
      if (mountedRef.current) setDraftError(null);
    } catch (error) {
      console.error('[Think recovery] Local writing could not be captured.', error);
      if (mountedRef.current) setDraftError(`Local recovery copy unavailable: ${error instanceof Error ? error.message : 'Device storage failed'}. Keep this editor open and copy your writing.`);
    }
  }, [draftIdentity, draftEpoch, draftId, liveDocument]);

  const doSave = useCallback(async () => {
    if (!presenceReadyRef.current) return false;
    if (historyBusyRef.current || conflictRef.current) return false;
    let detachedBody: string | undefined;
    if (links.pending && isDirtyRef.current) {
      try {
        // A manual save or navigation can arrive before the idle linking pass.
        const result = await links.inspect(() => mountedRef.current, () => !historyBusyRef.current && !conflictRef.current);
        detachedBody = result.detachedBody;
      } catch (error) {
        console.error('[note links] Saving without automatic links:', error);
        if (mountedRef.current) setNotification({ kind: 'error', msg: 'Automatic links failed. Your writing will still be saved.' });
      }
    }
    while (saveInFlightRef.current !== null) {
      if (!await saveInFlightRef.current) return false;
    }
    if (historyBusyRef.current || conflictRef.current) return false;
    if (!isDirtyRef.current) return workMetadataSave.current(savedDocRef.current.revision ?? 0);
    let sessionEnded = false;
    try { sessionEnded = draftEpoch !== null && noteDraftIdentity.epoch() !== draftEpoch; }
    catch (error) { console.error('[Think recovery] Recovery session could not be checked; server saving will still be attempted.', error); }
    if (draftIdentity === null || noteDraftIdentity.get() !== draftIdentity || sessionEnded) {
      if (mountedRef.current) setNotification({ kind: 'error', msg: 'Saving paused: the account or recovery session changed. Copy your writing before reopening this note.' });
      return false;
    }
    persistDraft();
    const submittedLocal = localDraftRef.current;
    // A concurrent edit can set this mutable flag again while the save is in flight.
    // eslint-disable-next-line react-hooks/immutability
    isDirtyRef.current = false;
    let failure = 'Save failed - your draft is retained; will retry';
    const author = athenaChangePendingRef.current ? 'athena' as const : undefined;
    athenaChangePendingRef.current = false;
    const submitted = liveDocument();
    if (detachedBody !== undefined) submitted.contentJson = detachedBody;
    const saving = saveNote(submitted, true, author).then(saved => {
      acceptSavedDocument(saved);
      void queryClient.invalidateQueries({ queryKey: ['note-backlinks'] });
      void queryClient.invalidateQueries({ queryKey: ['unlinked-mentions'] });
      void queryClient.invalidateQueries({ queryKey: ['entity-link'] });
      void queryClient.invalidateQueries({ queryKey: ['entity-link-search'] });
      void queryClient.invalidateQueries({ queryKey: ['link-preview'] });
      void queryClient.invalidateQueries({ queryKey: ['passage-search'] });
      try {
        if (isDirtyRef.current) persistDraft();
        else if (submittedLocal) removeNoteDraftIfUnchanged(localStorage, submittedLocal.draft, submittedLocal.raw);
      } catch (error) {
        console.error('[Think recovery] Accepted save could not clear its local copy.', error);
        if (mountedRef.current) setDraftError('Writing was saved to the server, but its local recovery copy could not be removed. Review or discard it in Recovery.');
      }
      if (mountedRef.current) {
        onSavedRef.current(saved);
        setHistoryRefresh(value => value + 1);
        void refreshPublication();
      }
      return true;
    }).catch((err: unknown) => {
      console.error('[NoteEditor] save failed:', err);
      if (isAxiosError(err) && err.response?.status === 409) {
        conflictRef.current = true;
        setSaveConflict(true);
        failure = 'This note changed elsewhere. Autosave paused. Copy your draft before reopening the saved note.';
      } else if (err instanceof Error) {
        failure = `Save failed - draft retained: ${err.message}`;
      }
      return false;
    });
    saveInFlightRef.current = saving;
    const ok = await saving;
    saveInFlightRef.current = null;
    if (ok) {
      setNotification({ kind: 'success', msg: 'Saved' });
      setTimeout(() => { setNotification(current => current?.kind === 'success' ? null : current); }, SAVED_BANNER_DURATION_MS);
    } else {
      isDirtyRef.current = true;
      if (author) athenaChangePendingRef.current = true;
      persistDraft();
      setNotification({ kind: 'error', msg: failure });
    }
    if (ok && !await workMetadataSave.current(savedDocRef.current.revision ?? 0)) {
      setNotification({ kind: 'error', msg: 'Body saved, but work properties could not be saved. Your properties draft is retained; review the Metadata panel.' });
      return false;
    }
    return ok;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { workSaveNote.current = doSave; }, [doSave]);

  useEffect(() => {
    let active = true;
    let identities: Awaited<ReturnType<typeof acquireEditorIdentities>> = [];
    const registered = new Map<string, () => Promise<boolean>>();
    const start = (async (): Promise<void> => {
      if (!draftIdentity) throw new Error('The original signed-in identity is required.');
      identities = await acquireEditorIdentities(doc.id, draftIdentity, draftId);
      for (const identity of identities) {
        const registration = await api.setNoteEditorPresence(doc.id, identity.id, identity.registrationId, true);
        if (!registration.success) throw new Error(registration.error.message);
        registered.set(identity.id, await api.prepareNoteEditorClose(doc.id, identity.id, identity.registrationId));
      }
      const current = await api.getNote(doc.id);
      if (!current.success) throw new Error(current.error.message);
      if (!active) return;
      const accepted = fromApiNote(current.data);
      if ((accepted.revision ?? 0) > (savedDocRef.current.revision ?? 0)) {
        if (isDirtyRef.current || saveInFlightRef.current) throw new Error('Pending writing must be reviewed before loading the latest saved note.');
        suppressChangesRef.current = true;
        try {
          const blocks = JSON.parse(accepted.contentJson) as PartialBlock[];
          editorRef.current.replaceBlocks(editorRef.current.document, blocks.length ? blocks : [{ type: 'paragraph', content: '' }]);
          acceptSavedDocument(accepted);
          restoredBodyRef.current = JSON.stringify(editorRef.current.document);
          contentTypeRef.current = accepted.contentType; setContentType(accepted.contentType);
          projectIdRef.current = accepted.projectId ?? ''; setProjectId(projectIdRef.current);
          githubPathRef.current = accepted.githubPath; setGithubPath(accepted.githubPath);
          onSavedRef.current(accepted);
          setHistoryRefresh(value => value + 1);
        } finally { suppressChangesRef.current = false; }
      }
      presenceReadyRef.current = true;
      setPresenceReady(true);
    })().catch((error: unknown) => {
      console.error('[Think] Could not register note editor:', error);
      if (active) setNotification({ kind: 'error', msg: `This note cannot be opened for editing: ${describeApiError(error)}. Reopen it to try again.` });
    });
    const onPageHide = (event: PageTransitionEvent): void => {
      if (event.persisted || isDirtyRef.current || saveInFlightRef.current || historyBusyRef.current || conflictRef.current || workPendingRef.current) return;
      for (const identity of identities) {
        try {
          if (!identity.hasRecovery()) {
            const close = registered.get(identity.id);
            if (close) void close().then(closed => { if (closed) identity.release(true); }, (error: unknown) => { console.error('[Think] Could not close the editing session:', error); });
          }
        }
        catch (error) { console.error('[Think] Could not inspect local recovery:', error); }
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      active = false;
      window.removeEventListener('pagehide', onPageHide);
      void start.then(async () => {
        let saved = presenceReadyRef.current ? await doSave() : !isDirtyRef.current && !saveInFlightRef.current;
        while (saved && isDirtyRef.current) saved = await doSave();
        for (const identity of identities) {
          try {
            if (!saved || !registered.has(identity.id) || identity.hasRecovery()) { identity.release(false); continue; }
            const closed = await api.setNoteEditorPresence(doc.id, identity.id, identity.registrationId, false);
            if (!closed.success) throw new Error(closed.error.message);
            identity.release(true);
          } catch (error) {
            identity.release(false);
            console.error('[Think] Could not confirm note editor closure:', error);
          }
        }
      }).catch((error: unknown) => {
        identities.forEach(identity => identity.release(false));
        console.error('[Think] Could not confirm note editor closure:', error);
      });
    };
  }, [doc.id, doSave, draftId, draftIdentity, acceptSavedDocument]);

  // A background Athena task saved edits on the server: show them, unless he's typing.
  useEffect(() => setNoteReloadBridge(doc.id, async () => {
    const target = editorRef.current;
    if (!mountedRef.current || getActiveBlockNoteEditor() !== target || draftIdentity === null || noteDraftIdentity.get() !== draftIdentity) return;
    const result = await api.getNote(doc.id);
    if (!mountedRef.current || editorRef.current !== target || getActiveBlockNoteEditor() !== target
      || savedDocRef.current.id !== doc.id || noteDraftIdentity.get() !== draftIdentity) return;
    if (!result.success) throw new Error(result.error.message);
    if (result.data.id !== doc.id) throw new Error('The saved note did not match the open editor.');
    const accepted = fromApiNote(result.data);
    if ((accepted.revision ?? 0) <= (savedDocRef.current.revision ?? 0)) return;
    if (isDirtyRef.current || saveInFlightRef.current || historyBusyRef.current || conflictRef.current) {
      conflictRef.current = true;
      setSaveConflict(true);
      setNotification({ kind: 'error', msg: 'Athena saved changes to this note while you were typing. Your writing is kept; resolve it before carrying on.' });
      return;
    }
    suppressChangesRef.current = true;
    try {
      const blocks = JSON.parse(accepted.contentJson) as PartialBlock[];
      editorRef.current.replaceBlocks(editorRef.current.document, blocks.length ? blocks : [{ type: 'paragraph', content: '' }]);
      acceptSavedDocument(accepted);
      restoredBodyRef.current = JSON.stringify(editorRef.current.document);
      isDirtyRef.current = false;
      onSavedRef.current(accepted);
      setHistoryRefresh(value => value + 1);
    } finally { suppressChangesRef.current = false; }
  }), [doc.id, draftIdentity, acceptSavedDocument]);

  useEffect(() => {
    if (!workEnabled) return;
    return setWorkChatBridge(doc.id, async () => {
      if (!await doSave()) throw new Error('Save the note and its properties before asking Athena to change it.');
      if (historyBusyRef.current || conflictRef.current) throw new Error('Resolve the note conflict before continuing.');
      historyBusyRef.current = true;
      setHistoryBusy(true);
      editorRef.current.isEditable = false;
      return async (changed: boolean): Promise<void> => {
        try {
          if (changed && mountedRef.current && getActiveBlockNoteEditor() === editorRef.current) {
            const result = await api.getNote(doc.id);
            if (!result.success) throw new Error(result.error.message);
            const accepted = fromApiNote(result.data);
            suppressChangesRef.current = true;
            try {
              const blocks = JSON.parse(accepted.contentJson) as PartialBlock[];
              editorRef.current.replaceBlocks(editorRef.current.document, blocks.length ? blocks : [{ type: 'paragraph', content: '' }]);
              acceptSavedDocument(accepted);
              restoredBodyRef.current = JSON.stringify(editorRef.current.document);
              isDirtyRef.current = false;
              onSavedRef.current(accepted);
              await reloadWork();
            } finally { suppressChangesRef.current = false; }
          }
        } catch (error) {
          console.error('[Think work content] Athena refresh failed:', error);
          if (mountedRef.current) setNotification({ kind: 'error', msg: 'Athena finished, but the saved content could not be refreshed. Reopen the note before editing.' });
          throw error;
        } finally {
          historyBusyRef.current = false;
          editorRef.current.isEditable = true;
          if (mountedRef.current) setHistoryBusy(false);
        }
      };
    });
  }, [doc.id, doSave, workEnabled, reloadWork, acceptSavedDocument]);

  useEffect(() => {
    onSaveReady?.(async () => {
      do { if (!await doSave()) return false; } while (isDirtyRef.current);
      return true;
    });
    return () => { onSaveReady?.(null); };
  }, [doSave, onSaveReady]);

  useEffect(() => {
    if (!passageRequest || passageRequest.noteId !== doc.id) return;
    // A passage can only be focused after returning the editor to Write view.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (showingHtml) { setDocumentView('md'); return; }
    const frame = window.requestAnimationFrame(() => {
      const target = editorScrollRef.current?.querySelector<HTMLElement>(
        `[data-passage-id="${CSS.escape(passageRequest.passageId)}"]`);
      consumePassageNavigation(passageRequest.sequence);
      if (!target) { passageError('The tagged passage is no longer in this note.'); return; }
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.focus({ preventScroll: true });
    });
    return () => { window.cancelAnimationFrame(frame); };
  }, [doc.id, passageError, passageRequest, showingHtml]);

  useEffect(() => {
    if (doc.id !== savedDocRef.current.id || (doc.revision ?? 0) <= (savedDocRef.current.revision ?? 0)) return;
    if (isDirtyRef.current || saveInFlightRef.current || historyBusyRef.current) {
      conflictRef.current = true;
      setSaveConflict(true);
      setNotification({ kind: 'error', msg: 'This document changed elsewhere. Your writing is retained; resolve it before continuing.' });
      return;
    }
    suppressChangesRef.current = true;
    try {
      const blocks = JSON.parse(doc.contentJson) as PartialBlock[];
      editorRef.current.replaceBlocks(editorRef.current.document, blocks.length ? blocks : [{ type: 'paragraph', content: '' }]);
      restoredBodyRef.current = JSON.stringify(editorRef.current.document);
      acceptSavedDocument(doc);
      // Keep metadata controls in step with the accepted external revision.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      contentTypeRef.current = doc.contentType; setContentType(doc.contentType);
      projectIdRef.current = doc.projectId ?? ''; setProjectId(projectIdRef.current);
      setHistoryRefresh(value => value + 1);
    } catch (err) {
      console.error('[NoteEditor] Could not refresh the saved original:', err);
      conflictRef.current = true; setSaveConflict(true);
      setNotification({ kind: 'error', msg: 'The saved document could not be refreshed. Your open writing is retained.' });
    } finally { suppressChangesRef.current = false; }
  }, [doc, acceptSavedDocument]);

  const runExclusive = useCallback(async (work: () => Promise<void>, allowReviewedConflict = false): Promise<void> => {
    if (!presenceReadyRef.current) throw new NoteActionNotReady('The note editor has not yet been registered. No changes were applied.');
    if (historyBusyRef.current) throw new NoteActionNotReady('A note operation is already running. Please wait.');
    if (conflictRef.current && !allowReviewedConflict) throw new Error('The saved note changed elsewhere. Copy your draft before reopening the saved note.');
    historyBusyRef.current = true;
    setHistoryBusy(true);
    editorRef.current.isEditable = false;
    try {
      while (saveInFlightRef.current !== null) {
        if (!await saveInFlightRef.current && !allowReviewedConflict) throw new Error('The previous save failed. Your draft is retained; retry after saving.');
      }
      if (!mountedRef.current || getActiveBlockNoteEditor() !== editorRef.current) throw new Error('The open note changed. No editor changes applied.');
      await work();
      setHistoryRefresh(value => value + 1);
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 409 && err.response.data?.error?.code !== 'NOTE_NAMES_STALE'
        && !String(err.response.data?.error?.code).startsWith('GITHUB_')) {
        conflictRef.current = true;
        if (mountedRef.current) setSaveConflict(true);
      }
      throw err;
    } finally {
      historyBusyRef.current = false;
      editorRef.current.isEditable = true;
      if (mountedRef.current) setHistoryBusy(false);
    }
  }, []);

  const decideName = async (decision: NoteNameDecision, view: NoteNames): Promise<void> => {
    if (!await doSave()) throw new Error('Save your writing before acting on a name.');
    await runExclusive(async () => {
      if (isDirtyRef.current || view.revision !== (savedDocRef.current.revision ?? 0)) {
        throw new Error('The writing changed. Choose a name again once Athena has checked the saved note.');
      }
      const response = await api.decideNoteName(doc.id, { ...decision, revision: view.revision, signature: view.signature });
      if (!response.success) throw new Error(response.error.message);
      if (decision.action === 'dismiss') return;
      if (!response.data) throw new Error('The linked note was not returned. Reopen it before continuing.');
      for (const key of ['people', 'companies', 'entity-link-search', 'note-backlinks', 'unlinked-mentions', 'link-preview']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      if (!mountedRef.current || getActiveBlockNoteEditor() !== editorRef.current) return;
      const accepted = fromApiNote(response.data);
      suppressChangesRef.current = true;
      try {
        editor.replaceBlocks(editor.document, JSON.parse(accepted.contentJson) as PartialBlock[]);
        acceptSavedDocument({ ...savedDocRef.current, ...accepted });
        restoredBodyRef.current = JSON.stringify(editor.document);
        onSavedRef.current(savedDocRef.current);
      } finally { suppressChangesRef.current = false; }
    });
  };

  useEffect(() => setNoteActionBridge(doc.id, async (protect, action, expectedRevision) => {
    if (!action) {
      // A flush saves user typing, not an Athena edit. Do not dirty a clean note or change its author.
      if (!presenceReadyRef.current || !await doSave() || isDirtyRef.current || !mountedRef.current
        || getActiveBlockNoteEditor() !== editorRef.current) {
        throw new NoteActionNotReady('The open note could not be confirmed saved. Your draft is retained.');
      }
      return;
    }
    await runExclusive(async () => {
      if (expectedRevision !== undefined && (isDirtyRef.current || expectedRevision !== savedDocRef.current.revision)) {
        throw new NoteActionNotReady('The note changed while Athena was preparing these edits. Your writing was left alone.');
      }
      if (protect) {
        const result = await api.checkpointNote(doc.id, serialise(liveDocument()), savedDocRef.current.revision ?? 0);
        if (!result.success) throw new Error(result.error.message);
        acceptSavedDocument(fromApiNote(result.data));
        if (isDirtyRef.current) persistDraft();
        if (mountedRef.current) onSavedRef.current(savedDocRef.current);
      }
      if (!mountedRef.current || getActiveBlockNoteEditor() !== editorRef.current) throw new Error('The open note changed. No Athena changes applied.');
      action();
      isDirtyRef.current = true;
      athenaChangePendingRef.current = true;
      persistDraft();
    });
    if (!await doSave()) throw new Error('Athena changes are in the open draft, but the save was not confirmed. Resolve the save error in the note; do not reapply the changes.');
  }), [doc.id, liveDocument, runExclusive, persistDraft, doSave, acceptSavedDocument]);

  const restoreVersion = useCallback(async (versionId: string): Promise<void> => {
    await runExclusive(async () => {
      // Include the live draft in the restore transaction so pruning cannot
      // evict the selected oldest checkpoint during a separate preceding save.
      const result = await api.restoreNoteVersion(doc.id, versionId, savedDocRef.current.revision ?? 0, serialise(liveDocument()));
      if (!result.success) throw new Error(result.error.message);
      const restored = fromApiNote(result.data);
      if (!mountedRef.current || getActiveBlockNoteEditor() !== editorRef.current) return;
      const blocks = JSON.parse(restored.contentJson) as PartialBlock[];
      suppressChangesRef.current = true;
      try {
        editorRef.current.replaceBlocks(editorRef.current.document, blocks.length ? blocks : [{ type: 'paragraph', content: '' }]);
        restoredBodyRef.current = JSON.stringify(editorRef.current.document);
        contentTypeRef.current = restored.contentType;
        setContentType(restored.contentType);
        acceptSavedDocument(restored);
        isDirtyRef.current = false;
        onSavedRef.current(restored);
        setNotification({ kind: 'success', msg: 'Restored writing. Your previous writing is in History.' });
      } finally { suppressChangesRef.current = false; }
    });
  }, [doc.id, liveDocument, runExclusive, acceptSavedDocument]);

  const recoverLocalWriting = useCallback(async (draft: NoteDraft, expectedRaw: string, reviewedRevision: number): Promise<void> => {
    await runExclusive(async () => {
      if (!draftIdentity || noteDraftIdentity.get() !== draftIdentity || draft.identity !== draftIdentity || draft.noteId !== doc.id
        || draftEpoch === null || noteDraftIdentity.epoch() !== draftEpoch) {
        throw new Error('The account or note changed. No local writing was restored.');
      }
      if (isDirtyRef.current) storeNoteDraft(localStorage, captureNoteDraft(draftIdentity, crypto.randomUUID(), liveDocument()));
      const ownCopy = localDraftRef.current;
      const result = await api.recoverNoteDraft(doc.id, draft.writing, reviewedRevision);
      if (!result.success) throw new Error(result.error.message);
      const restored = fromApiNote(result.data);
      if (!mountedRef.current || getActiveBlockNoteEditor() !== editorRef.current || noteDraftIdentity.get() !== draftIdentity
        || noteDraftIdentity.epoch() !== draftEpoch) throw new Error('Writing was restored on the server, but the open note or account changed. Reopen the source note to review it.');
      suppressChangesRef.current = true;
      try {
        const blocks = JSON.parse(restored.contentJson) as PartialBlock[];
        editorRef.current.replaceBlocks(editorRef.current.document, blocks.length ? blocks : [{ type: 'paragraph', content: '' }]);
        restoredBodyRef.current = JSON.stringify(editorRef.current.document);
        contentTypeRef.current = restored.contentType; setContentType(restored.contentType);
        acceptSavedDocument(restored); isDirtyRef.current = false;
        conflictRef.current = false; setSaveConflict(false);
        onSavedRef.current(restored);
        if (!removeNoteDraftIfUnchanged(localStorage, draft, expectedRaw)) throw new Error('Server writing was restored, but the local copy changed and was retained for review.');
        if (ownCopy) removeNoteDraftIfUnchanged(localStorage, ownCopy.draft, ownCopy.raw);
        setNotification({ kind: 'success', msg: 'Local writing restored; previous saved writing is in History.' });
      } finally { suppressChangesRef.current = false; }
    }, true);
  }, [doc.id, draftIdentity, draftEpoch, liveDocument, runExclusive, acceptSavedDocument]);

  const [creatingDiagram, setCreatingDiagram] = useState(false);
  async function createDiagram(): Promise<void> {
    if (onCreateDiagram === undefined || creatingDiagram) return;
    setCreatingDiagram(true);
    try {
      if (!await doSave()) return;
      while (isDirtyRef.current) {
        if (!await doSave()) return;
      }
      await onCreateDiagram(doc.id);
    } catch (err) {
      setNotification({ kind: 'error', msg: err instanceof Error ? err.message : 'Could not create diagram' });
    } finally { setCreatingDiagram(false); }
  }

  useEffect(() => {
    if (!showingHtml || usesDesignVisual) return;
    let active = true;
    let revision = 0;
    const render = (): void => {
      const currentRevision = ++revision;
      setPreviewHtml(null);
      setPreviewError(null);
      void prepareEntityLinkExport(editor.document).then(() => {
        if (active && revision === currentRevision) setPreviewHtml(editor.blocksToHTMLLossy(editor.document));
      }).catch((error: unknown) => {
        console.error('[NoteEditor] HTML preview failed:', error);
        if (active && revision === currentRevision) setPreviewError('Could not prepare the HTML view. Switch to MD to continue editing.');
      });
    };
    render();
    const unsubscribe = editor.onChange(render);
    return () => { active = false; unsubscribe(); };
  }, [editor, showingHtml, usesDesignVisual]);

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let observedBody = JSON.stringify(editor.document);
    const unsubscribe = editor.onChange(() => {
      const body = JSON.stringify(editor.document);
      if (body === observedBody) return;
      observedBody = body;
      if (suppressChangesRef.current) { updateStats(); return; }
      if (restoredBodyRef.current === JSON.stringify(editor.document)) { updateStats(); return; }
      restoredBodyRef.current = null;
      isDirtyRef.current = true;
      persistDraft();
      updateStats();
      updateToolbarState();
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => { void doSave(); }, 3_000);
    });
    updateStats(); // initial
    return () => {
      unsubscribe();
      if (debounceTimer !== null) clearTimeout(debounceTimer);
    };
  }, [editor, doSave, updateStats, updateToolbarState, persistDraft]);

  useEffect(() => {
    const capture = (): void => { if (isDirtyRef.current) persistDraft(); };
    window.addEventListener('pagehide', capture);
    window.addEventListener('beforeunload', capture);
    return () => { window.removeEventListener('pagehide', capture); window.removeEventListener('beforeunload', capture); };
  }, [persistDraft]);

  useEffect(() => {
    const unsubscribe = editor.onSelectionChange(() => { updateToolbarState(); });
    updateToolbarState(); // initial
    return () => { unsubscribe(); };
  }, [editor, updateToolbarState]);

  useEffect(() => {
    const timer = setInterval(() => { void doSave(); }, AUTOSAVE_INTERVAL_MS);
    return () => { clearInterval(timer); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!exportMenuOpen) return;
    exportMenuRef.current?.querySelector<HTMLButtonElement>('[role="menu"] button:not(:disabled)')?.focus();
    const close = (e: MouseEvent): void => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [exportMenuOpen]);

  function slugifyTitle(title: string): string {
    const trimmed = title.trim().length > 0 ? title.trim() : UNTITLED_DOCUMENT;
    return trimmed.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'note';
  }

  function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function confirmMarkdownWithoutTags(action: 'export' | 'copy' | 'share' | 'publish'): Promise<boolean> {
    if (passageTagKeys(editorRef.current.document).size === 0) return true;
    return confirmDialog(
      'Markdown does not include passage tags. The tags remain in the Think note, but cannot be restored from the Markdown.',
      { title: 'Passage tags in Markdown', confirmLabel: `${action[0]!.toUpperCase()}${action.slice(1)} without tags` },
    );
  }

  async function handleExportMarkdown(): Promise<void> {
    setExportMenuOpen(false);
    if (!await confirmMarkdownWithoutTags('export')) return;
    setExporting(true);
    try {
      await prepareEntityLinkExport(editor.document);
      const markdown = contentType === 'script'
        ? scriptMarkdown(editor.document, blocks => editor.blocksToMarkdownLossy(blocks))
        : editor.blocksToMarkdownLossy(editor.document);
      const header = `# ${savedDocRef.current.title || UNTITLED_DOCUMENT}\n\n`;
      const blob = new Blob([header + markdown], { type: 'text/markdown;charset=utf-8' });
      downloadBlob(blob, `${slugifyTitle(savedDocRef.current.title)}.md`);
      setNotification({ kind: 'success', msg: 'Exported as Markdown' });
    } catch (err) {
      console.error('[NoteEditor] markdown export failed:', err);
      setNotification({ kind: 'error', msg: 'Export failed' });
    } finally {
      setExporting(false);
      setTimeout(() => { setNotification(null); }, SAVED_BANNER_DURATION_MS);
    }
  }

  async function handleCopyNote(): Promise<void> {
    if (!await confirmMarkdownWithoutTags('copy')) return;
    setCopying(true);
    try {
      const blocks = editorRef.current.document;
      await prepareEntityLinkExport(blocks);
      const markdown = await editorRef.current.blocksToMarkdownLossy(blocks);
      const headingTitle = extractTitle(blocks);
      const title = headingTitle === UNTITLED_DOCUMENT ? savedDocRef.current.title : headingTitle;
      const hasTitle = blocks.some((block) => block.type === 'heading') && headingTitle !== UNTITLED_DOCUMENT;
      await navigator.clipboard.writeText(hasTitle ? markdown : `# ${title || UNTITLED_DOCUMENT}\n\n${markdown}`);
      setNotification({ kind: 'success', msg: 'Copied whole note' });
    } catch (err) {
      console.error('[NoteEditor] copy note failed:', err);
      setNotification({ kind: 'error', msg: 'Could not copy note. Check clipboard permissions and try again.' });
    } finally {
      setCopying(false);
      setTimeout(() => { setNotification(null); }, SAVED_BANNER_DURATION_MS);
    }
  }

  async function handleExportWord(): Promise<void> {
    setExportMenuOpen(false);
    setExporting(true);
    try {
      const blocks = editorRef.current.document;
      await prepareEntityLinkExport(blocks);
      const { createWordExport } = await import('./wordExport');
      const headingTitle = extractTitle(blocks);
      const title = headingTitle === UNTITLED_DOCUMENT ? savedDocRef.current.title : headingTitle;
      const blob = await createWordExport(blocks, title || UNTITLED_DOCUMENT);
      downloadBlob(blob, `${slugifyTitle(title)}.docx`);
      setNotification({ kind: 'success', msg: 'Exported as Word without hyperlinks' });
    } catch (err) {
      console.error('[NoteEditor] Word export failed:', err);
      setNotification({ kind: 'error', msg: 'Could not export Word document. Please try again.' });
    } finally {
      setExporting(false);
      setTimeout(() => { setNotification(null); }, SAVED_BANNER_DURATION_MS);
    }
  }

  const [preparingEmail, setPreparingEmail] = useState(false);
  async function shareNoteText(): Promise<void> {
    if (!await confirmMarkdownWithoutTags('share')) return;
    setPreparingEmail(true); setExportMenuOpen(false);
    try {
      const blocks = structuredClone(editorRef.current.document);
      const heading = extractTitle(blocks);
      const title = heading === UNTITLED_DOCUMENT ? savedDocRef.current.title : heading;
      await prepareEntityLinkExport(blocks);
      const markdown = await editorRef.current.blocksToMarkdownLossy(blocks);
      const body = heading === UNTITLED_DOCUMENT ? `# ${title}\n\n${markdown}` : markdown;
      if (!body.trim() || body.length > 200_000) throw new Error('The note must contain text and be no more than 200,000 characters to share by email.');
      if (mountedRef.current) setEmailContent({ title, note: { title, markdown: body } });
    } catch (err) {
      console.error('[NoteEditor] Could not prepare note email:', err);
      setNotification({ kind: 'error', msg: err instanceof Error ? err.message : 'Could not prepare the note for email.' });
    } finally { if (mountedRef.current) setPreparingEmail(false); }
  }

  async function handleExportImage(): Promise<void> {
    setExportMenuOpen(false);
    setExporting(true);
    try {
      const node = editorScrollRef.current;
      if (node === null) throw new Error('editor not mounted');
      const dataUrl = await toPng(node, {
        backgroundColor: '#161616',
        pixelRatio: 2,
        cacheBust: true,
      });
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      downloadBlob(blob, `${slugifyTitle(savedDocRef.current.title)}.png`);
      setNotification({ kind: 'success', msg: 'Exported as Image' });
    } catch (err) {
      console.error('[NoteEditor] image export failed:', err);
      setNotification({ kind: 'error', msg: 'Export failed' });
    } finally {
      setExporting(false);
      setTimeout(() => { setNotification(null); }, SAVED_BANNER_DURATION_MS);
    }
  }

  useEffect(() => {
    const handleVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') { void doSave(); }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => { document.removeEventListener('visibilitychange', handleVisibilityChange); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // The ref guards asynchronous work after this editor unmounts.
    // eslint-disable-next-line react-hooks/immutability
    mountedRef.current = true;
    return () => { if (isDirtyRef.current) persistDraft(); mountedRef.current = false; void doSave(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleGitHubConfirm(repo: string, filePath: string, commitMessage: string): Promise<void> {
    setGithubModalOpen(false);
    if (githubBusy) return;
    if (!await confirmMarkdownWithoutTags('publish')) return;
    setGithubBusy(true);
    try {
      if (!await doSave()) return;
      const result = await pushToGitHub({
        repo, noteId: doc.id, expectedRevision: savedDocRef.current.revision ?? 0, filePath, commitMessage,
      });
      if (!mountedRef.current) return;
      setPublication(result);
      githubPathRef.current = result.path;
      setGithubPath(result.path);
      setGithubError('');
      setNotification({ kind: 'success', msg: `Published to GitHub: ${result.path}. Future saves update this file.` });
    } catch (err) {
      console.error('[NoteEditor] GitHub publish failed:', err);
      setNotification({ kind: 'error', msg: isAxiosError(err) ? err.response?.data?.error?.message ?? err.message : err instanceof Error ? err.message : 'Push failed' });
      await refreshPublication();
    } finally { if (mountedRef.current) setGithubBusy(false); }
  }

  async function reviewGitHub(): Promise<void> {
    if (githubBusy) return;
    setGithubBusy(true);
    try {
      const result = await api.getNoteGitHubRemote(doc.id);
      if (!result.success) throw new Error(result.error.message);
      await prepareEntityLinkExport(editorRef.current.document);
      const think = await editorRef.current.blocksToMarkdownLossy(editorRef.current.document);
      setGithubReview({ ...result.data, think });
    } catch (err) {
      setGithubError(err instanceof Error ? err.message : 'Could not load GitHub version.');
    } finally { setGithubBusy(false); }
  }

  async function resolveGitHub(choice: 'think' | 'github'): Promise<void> {
    if (!githubReview || githubBusy) return;
    if (choice === 'think' && !await confirmMarkdownWithoutTags('publish')) return;
    setGithubBusy(true);
    try {
      if (!await doSave()) return;
      await runExclusive(async () => {
        const result = await api.resolveNoteGitHub(doc.id, choice, githubReview.sha, savedDocRef.current.revision ?? 0);
        if (!result.success) throw new Error(result.error.message);
        setPublication(result.data);
        if (choice === 'github') {
          const loaded = await api.getNote(doc.id);
          if (!loaded.success) throw new Error(loaded.error.message);
          const accepted = fromApiNote(loaded.data);
          if (!mountedRef.current || getActiveBlockNoteEditor() !== editorRef.current) return;
          suppressChangesRef.current = true;
          try {
            const blocks = JSON.parse(accepted.contentJson) as PartialBlock[];
            editorRef.current.replaceBlocks(editorRef.current.document, blocks.length ? blocks : [{ type: 'paragraph', content: '' }]);
            restoredBodyRef.current = JSON.stringify(editorRef.current.document);
            acceptSavedDocument(accepted);
            isDirtyRef.current = false;
            onSavedRef.current(accepted);
          } finally { suppressChangesRef.current = false; }
        }
        setGithubReview(null);
        setGithubError('');
        setNotification({ kind: 'success', msg: choice === 'github' ? 'Accepted GitHub writing. Your previous writing is in History.' : 'Published Think writing. Automatic updates resumed.' });
      });
    } catch (err) {
      setGithubError(isAxiosError(err) ? err.response?.data?.error?.message ?? err.message : err instanceof Error ? err.message : 'Could not resolve GitHub conflict.');
      setGithubReview(null);
      await refreshPublication();
    } finally { setGithubBusy(false); }
  }

  const headingTitle = extractTitle(editor.document);
  const publicationTitle = headingTitle === UNTITLED_DOCUMENT ? savedTitle : headingTitle;
  const defaultCommitMsg = `Add note: ${publicationTitle}`;
  const defaultFilePath = publication?.path ?? `content/notes/${noteFilename(publicationTitle)}`;

  // GitHub status
  const ghStatus = publication?.status ?? 'not-pushed';
  const ghDotColor = ghStatus === 'synced' ? 'var(--kh-accent)' : '#525252';

  // Applied tags for metadata panel
  const appliedTags = flatTags.filter((t) => taxonomyTagIds.includes(t.id));
  const identity = useIdentity();
  const metadata: MetadataPanelProps = {
    workContext: work.data,
    ...(workEnabled ? { workProperties: <WorkContentProperties work={work} disabled={historyBusy || externalBusy || !presenceReady} /> }
      : contentType === 'deal-desk' ? { workProperties: <DealStageProperties noteId={doc.id} disabled={historyBusy || externalBusy || !presenceReady} /> } : {}),
    designPanel,
    ...(designPanelLabel !== undefined && { designPanelLabel }),
    writingBusy: historyBusy || externalBusy || !presenceReady, doc, onShowEditor, contentType,
    onContentTypeChange: value => {
      // Metadata changes must be marked dirty before the immediate save.
      // eslint-disable-next-line react-hooks/immutability
      setContentType(value); contentTypeRef.current = value; isDirtyRef.current = true;
      if (value === 'use-case') applyUseCaseTemplate();
      if (value === 'deliverable-brief') {
        const blocks = editorRef.current.document;
        if (extractPlainText(blocks).trim() === '') {
          editorRef.current.replaceBlocks(blocks, [
            { type: 'heading', props: { level: 1 }, content: savedDocRef.current.title },
            ...DELIVERABLE_BRIEF_HEADINGS.flatMap(heading => [
              { type: 'heading' as const, props: { level: 2 }, content: heading },
              { type: 'paragraph' as const, content: '' },
            ]),
          ]);
        }
      }
      if (value === 'deal-desk') {
        const blocks = editorRef.current.document;
        if (extractPlainText(blocks).trim() === '') {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          editorRef.current.replaceBlocks(blocks, dealDeskTemplate(savedDocRef.current.title) as any);
        }
      }
      persistDraft(); void doSave();
    },
    projectId, projects, onProjectChange: value => {
      // Save uses these refs immediately, before the next render.
      // eslint-disable-next-line react-hooks/immutability
      setProjectId(value); projectIdRef.current = value; isDirtyRef.current = true; void doSave();
    },
    taxonomyTagIds, appliedTags,
    autoTagIds: (noteTagObjects as Array<{ id: string; source?: string }>).filter(tag => tag.source === 'auto').map(tag => tag.id),
    noteId: doc.id, onTagIdsChange: ids => { setNoteTagsMutation.mutate(ids, {
      onError: error => setNotification({ kind: 'error', msg: describeApiError(error) }),
    }); },
    wordCount, readingTime, blockCount, ghStatus, ghDotColor, githubPath,
    githubUrl: publication?.url, githubError: githubError || publication?.error || '', githubBusy,
    onCheckGitHub: () => { void refreshPublication(true); },
    onPushToGitHub: () => { if (publication?.status === 'conflict') void reviewGitHub(); else setGithubModalOpen(true); },
    onRestoreVersion: restoreVersion, historyRefresh,
    ...(onOpenMap !== undefined && { onOpenMap }), ...(onMapNote !== undefined && { onMapNote }),
  };
  const showMetadata = !hideProperties || showingHtml;
  const actions = (
        <div className={actionsSlot ? 'notes-doc-actions kh-command-row' : 'notes-top-bar'}>
          <div className="notes-export-anchor kh-command-row" ref={exportMenuRef}>
            <button
              type="button"
              className="kb-import-btn"
              disabled={externalBusy}
              aria-label={exporting ? 'Exporting note' : githubBusy ? 'Publishing note' : 'Note actions'}
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              onClick={() => { setExportMenuOpen((v) => !v); }}
              onKeyDown={event => {
                if (event.key === 'ArrowDown') { event.preventDefault(); setExportMenuOpen(true); }
              }}
            >
              <ChevronDown size={16} /><span className="notes-action-label">{exporting ? 'Exporting…' : githubBusy ? 'Publishing…' : 'Actions'}</span>
            </button>
            {exportMenuOpen && (
              <ul className="kb-menu notes-actions-menu" role="menu" aria-label="Document actions"
                onBlur={event => {
                  if (event.relatedTarget instanceof Node && !exportMenuRef.current?.contains(event.relatedTarget)) {
                    setExportMenuOpen(false);
                  }
                }}
                onKeyDown={event => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    setExportMenuOpen(false);
                    exportMenuRef.current?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.focus();
                  } else navigateNoteActions(event);
                }}>
                <li role="menuitem">
                  <button type="button" className="kb-menu__item notes-copy-btn" disabled={copying} title="Copy the whole note, including unsaved changes"
                    onClick={() => { setExportMenuOpen(false); void handleCopyNote(); }}>
                    <Copy size={16} /> {copying ? 'Copying...' : 'Copy note'}
                  </button>
                </li>
                {onPresent && (
                  <li role="menuitem">
                    <button type="button" className="kb-menu__item" disabled={historyBusy}
                      onClick={() => { setExportMenuOpen(false); onPresent(); }}>
                      <PresentationFile size={16} /> Present
                    </button>
                  </li>
                )}
                {onStopPresenting && (
                  <li role="menuitem">
                    <button type="button" className="kb-menu__item kb-menu__item--stop-presenting"
                      title="Close the teleprompter output and keep this note open"
                      onClick={() => { setExportMenuOpen(false); onStopPresenting(); }}>
                      <PresentationFile size={16} /> Stop presenting
                    </button>
                  </li>
                )}
                <li role="menuitem">
                  <button type="button" className="kb-menu__item" disabled={historyBusy}
                    title="Open this note in a content-only, read-only window"
                    onClick={() => {
                      setExportMenuOpen(false);
                      const popup = window.open(`/think/notes/${encodeURIComponent(doc.id)}/popout`,
                        `athena-note-${doc.id}`, 'popup,width=960,height=800,resizable=yes,scrollbars=yes');
                      if (!popup) {
                        setNotification({ kind: 'error', msg: 'Pop-up blocked. Allow pop-ups for Athena, then try Pop out again.' });
                        return;
                      }
                      popup.opener = null;
                      popup.focus();
                      const unsaved = (): void => { setNotification({ kind: 'error', msg: 'The pop-out shows saved writing only. Current edits could not be saved; resolve the save error in Think before relying on the pop-out.' }); };
                      void doSave().then(saved => { if (!saved) unsaved(); }, unsaved);
                    }}>
                    <Launch size={16} /> Pop out
                  </button>
                </li>
                <li className="kb-menu__sep" role="separator" />
                <NoteActionGroup label="Export">
                <li role="menuitem">
                  <button type="button" className="kb-menu__item" disabled={exporting} onClick={() => { void handleExportMarkdown(); }}>
                    <DocumentExport size={16} /> Export as Markdown (.md)
                  </button>
                </li>
                <li role="menuitem">
                  <button type="button" className="kb-menu__item" disabled={exporting}
                    title="Keep document formatting and link labels, without clickable hyperlinks"
                    onClick={() => { void handleExportWord(); }}>
                    <DocumentExport size={16} /> Export as Word (.docx)
                  </button>
                </li>
                <li role="menuitem">
                  <button type="button" className="kb-menu__item" disabled={exporting} onClick={() => { void handleExportImage(); }}>
                    <ImageIcon size={16} /> Export as Image (.png)
                  </button>
                </li>
                </NoteActionGroup>
                <NoteActionGroup label="Share & publish">
                <li role="menuitem">
                  <button type="button" className="kb-menu__item" disabled={preparingEmail || externalBusy || historyBusy}
                    title="Email the current note text, including unsaved writing, with headings, lists and links"
                    onClick={() => { void shareNoteText(); }}>
                    <Launch size={16} /> {preparingEmail ? 'Preparing email...' : 'Share note by email'}
                  </button>
                </li>
                <li role="menuitem">
                  <button type="button" className="kb-menu__item" disabled={githubBusy}
                    onClick={() => { setExportMenuOpen(false); if (publication?.status === 'conflict') void reviewGitHub(); else setGithubModalOpen(true); }}>
                    <LogoGithub size={16} /> {githubBusy ? 'Publishing...' : 'Push to GitHub'}
                  </button>
                </li>
                <li role="menuitem">
                  <button type="button" className="kb-menu__item" disabled={!publication}
                    title={publication ? 'Email the published GitHub link; recipients need repository access' : 'Publish this note to GitHub before sharing its link'}
                    onClick={() => {
                      if (publication) { setEmailContent({ title: publicationTitle, url: publication.url }); setExportMenuOpen(false); }
                    }}>
                    <Launch size={16} /> Share GitHub note by email
                  </button>
                </li>
                </NoteActionGroup>
                <NoteActionGroup label="Create & build">
                {actionContent}
                {onMapNote && (
                  <li role="menuitem">
                    <button type="button" className="kb-menu__item" title="Open the brainstorm linked to this note, or start one with this note as its centre"
                      onClick={() => { setExportMenuOpen(false); onMapNote(doc.id); }}>
                      <Idea size={16} /> Linked brainstorm
                    </button>
                  </li>
                )}
                {onCreateDiagram && (
                  <li role="menuitem">
                    <button type="button" className="kb-menu__item" disabled={creatingDiagram} title="Create an editable diagram linked to this note"
                      onClick={() => { setExportMenuOpen(false); void createDiagram(); }}>
                      <Diagram size={16} /> {creatingDiagram ? 'Creating diagram...' : 'Linked diagram'}
                    </button>
                  </li>
                )}
                <li role="menuitem">
                  <button type="button" className="kb-menu__item" title="Turn this note into a build spec for GitHub cloud coding agents"
                    onClick={() => { setExportMenuOpen(false); setBuildDialogOpen(true); }}>
                    <Code size={16} /> Send to Build
                  </button>
                </li>
                </NoteActionGroup>
                {(onImport || onRecovery) && <NoteActionGroup label="Manage">
                {onImport && (
                  <li role="menuitem">
                    <button type="button" className="kb-menu__item" title="Import a Markdown or text file as a note"
                      onClick={() => { setExportMenuOpen(false); onImport(); }}>
                      <DocumentImport size={16} /> Import
                    </button>
                  </li>
                )}
                {onRecovery && (
                  <li role="menuitem">
                    <button type="button" className="kb-menu__item notes-recovery-launch" aria-haspopup="dialog"
                      onClick={() => { exportMenuRef.current?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.focus(); setExportMenuOpen(false); onRecovery(); }}>
                      <Renew size={16} /> Recovery
                    </button>
                  </li>
                )}
                </NoteActionGroup>}
                {onDelete && <li className="kb-menu__sep" role="separator" />}
                {onDelete && (
                  <li role="menuitem">
                    <button
                      type="button"
                      className="kb-menu__item kb-menu__item--danger"
                      onClick={async () => {
                        setExportMenuOpen(false);
                        if (!await confirmDialog(`Delete "${savedDocRef.current.title}"? This cannot be undone.`, { title: 'Delete note', confirmLabel: 'Delete', tone: 'danger' })) return;
                        onDelete(doc.id);
                      }}
                    >
                      <TrashCan size={16} /> Delete
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        </div>
  );
  const viewToggle = supportsHtmlView ? <DocumentViewToggle value={documentView} onChange={value => {
    if (!onBeforeViewChange) { setDocumentView(value); return; }
    void onBeforeViewChange().then(() => { setDocumentView(value); }).catch((error: unknown) => {
      setNotification({ kind: 'error', msg: error instanceof Error ? error.message : 'The current document could not be saved. The view has not changed.' });
    });
  }} pendingReview={reviewPending} artifact={usesDesignVisual} /> : null;
  const hostedEditor = useHostedNoteEditor({ metadata, showMetadata, actions, actionsSlot, viewToggle, header: headerContent, loading });

  return (
    <div className="notes-editor-panel">
      <fieldset className="notes-editor-lock" disabled={historyBusy || externalBusy || !presenceReady} aria-label="Think note" aria-busy={historyBusy || externalBusy || !presenceReady}>
      <div className="notes-editor-centre">
        {!hostedEditor && portalInto(actionsSlot, actions)}
        {!presenceReady && notification === null && <span role="status" className="notes-save-status">Connecting editor…</span>}
        {notification !== null && (
          <span role={notification.kind === 'error' ? 'alert' : 'status'}
            className={`notes-save-status notes-save-status--${notification.kind}${notification.kind === 'success' && notification.msg === 'Saved' ? ' notes-save-status--confirmation' : ''}`}>
            {notification.msg}
          </span>
        )}
        {saveConflict && <p role="alert" className="notes-save-status notes-save-status--error">This note changed elsewhere. Autosave paused. Copy your draft before reopening the saved note.</p>}
        {draftError && <p role="alert" className="notes-save-status notes-save-status--error">{draftError}</p>}
        <NoteDraftReview identity={recoverySnapshot === `${draftIdentity ?? ''}:${draftEpoch ?? ''}` ? draftIdentity : null}
          noteId={doc.id} currentDraftId={draftId} onRestore={recoverLocalWriting} />
        {!hostedEditor && headerContent}
        {!hostedEditor && viewToggle}

        {/* Editor scroll area — data-ctx-* enables right-click → Send to Canvas with note context */}
        <div
          className="notes-editor-scroll"
          onDoubleClick={event => {
            if (event.target instanceof HTMLImageElement) {
              setImagePreview({ source: event.target.currentSrc || event.target.src, title: event.target.alt || 'Note image' });
            }
          }}
          ref={editorScrollRef}
          data-ctx-title={doc.title}
          data-ctx-type="hub_ref"
          data-ctx-ref-id={doc.id}
          data-ctx-ref-type="note"
          data-ctx-source={`Note · ${contentType}`}
          {...(appliedTags.length > 0 ? { 'data-ctx-tags': appliedTags.map((t) => `${t.name}|${identity.hexForTag(t.id)}`).join(',') } : {})}
          {...(appliedTags.length > 0 ? { 'data-ctx-tag-ids': appliedTags.map((t) => t.id).join(',') } : {})}
        >
          {imagePreview && <ImageViewer image={imagePreview} onClose={() => { setImagePreview(null); }} />}
          {visualContent && <div className="kh-design-visual-host" hidden={!showingHtml}>{visualContent}</div>}
          {showingHtml && !visualContent && <div className="notes-editor-inner">
            <DocumentReview source={editor.blocksToMarkdownLossy(editor.document)} version={JSON.stringify(editor.document)}
                  matchMode="text" disabled={historyBusy || saveConflict || previewHtml === null || previewError !== null}
                  onPendingChange={setReviewPending} onApply={async proposal => {
                    await prepareEntityLinkExport(editor.document);
                    const matches = (blocks: typeof editor.document): number => blocks.reduce((total, block) =>
                      total + (Array.isArray(block.content) ? inlineText(block.content).split(proposal.find).length - 1 : 0)
                      + matches(block.children), 0);
                    if (matches(editor.document) !== 1) throw new Error('Select a unique passage within one paragraph or list item. No edits applied.');
                    const snapshot = JSON.stringify(editor.document);
                    await runNoteAction(doc.id, true, () => {
                      if (JSON.stringify(editor.document) !== snapshot) throw new Error('The document changed before acceptance. Review the current text.');
                      applyReviewedNoteText(editor, proposal.find, proposal.replacement);
                    });
                  }}>
                  {previewError !== null ? <p className="kh-document-view__error" role="alert">{previewError}</p>
                    : previewHtml === null ? <p className="kh-document-view__hint" role="status">Preparing HTML view...</p>
                    : <DocumentHtmlView html={previewHtml} label={`${doc.title} HTML view`} />}
                </DocumentReview>
          </div>}
          {!showingHtml && bodyContent}
          {!showingHtml && contentType === 'email-draft' && <EmailDraftFields work={work} disabled={historyBusy || externalBusy || work.busy || work.recoveryConflict} />}
          <div className={`notes-editor-inner${contentType === 'script' ? ' notes-editor-inner--script' : ''}${contentType === 'deal-desk' ? ' notes-editor-inner--deal-desk' : ''}`} hidden={showingHtml || bodyContent !== undefined}>
            {contentType === 'script' && <ScriptTools editor={editor} disabled={historyBusy || externalBusy} ready={presenceReady} noteId={doc.id} title={doc.title} save={doSave}
              view={scriptView} onViewChange={view => {
                setScriptView(view);
                // Athena's page context records which view the owner is looking at.
                queueMicrotask(() => { window.dispatchEvent(new Event('athena:script-visual-context')); });
              }} onPresent={onPresent} onPlayback={onPlayback} onOpenDemo={onOpenDemo} onOpenVisuals={onOpenVisuals} onStopPresenting={onStopPresenting}
              demoAppName={demoManifest?.app.name}
              onImportDemoPackage={onDemoPackageImported ? async file => {
                const files = readDemoPackageZip(new Uint8Array(await file.arrayBuffer()));
                const created = await importDemoPackage(files, projectId || undefined);
                onDemoPackageImported(created);
              } : undefined} />}
            {contentType === 'blog' && <BlogTools noteId={doc.id} title={doc.title} disabled={historyBusy || externalBusy} save={doSave} />}
            <DemoManifestContext.Provider value={demoManifest}>
            <div className="notes-editor-inner__write" hidden={contentType === 'script' && scriptView === 'storyboard'}>
            <BlockNoteViewWrapper
              editor={editor}
              theme={BLOCKNOTE_G100_THEME}
              slashMenu={false}
              editable={presenceReady && bodyContent === undefined && !historyBusy && !externalBusy && !(contentType === 'email-draft' && work.data?.status === 'sent')}
            >
              <DiagramSlashMenu editor={editor}
                onError={msg => { setNotification({ kind: 'error', msg }); }} />
              <PassageTagManager editor={editor} noteId={doc.id} save={doSave} onError={passageError}
                githubPublished={publication !== null} />
              <EntityLinkMenu editor={editor} noteId={doc.id} projectId={projectId}
                onError={msg => { setNotification({ kind: 'error', msg }); }} />
            </BlockNoteViewWrapper>
            </div>
            </DemoManifestContext.Provider>
          </div>
          {!showingHtml && !bodyContent && footerContent}
        </div>
        {!showingHtml && !bodyContent && <LinkSuggestionBar editor={editor} noteId={doc.id} links={links}
          revision={doc.revision ?? 0} decide={decideName}
          disabled={historyBusy || externalBusy || !presenceReady || saveConflict || (contentType === 'email-draft' && work.data?.status === 'sent')} />}
        {!showingHtml && !bodyContent && <ExtractionMarks noteId={doc.id} scrollRef={editorScrollRef} />}

        {/* Bottom toolbar */}
        {!showingHtml && !bodyContent && <div className="notes-bottom-toolbar kh-command-row">
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.blockType === 'heading' && toolbarState.level === 1 ? ' notes-tb-btn--active' : ''}`}
            title="Heading 1"
            aria-label="Heading 1"
            aria-pressed={toolbarState.blockType === 'heading' && toolbarState.level === 1}
            onClick={() => { toggleHeading(1); }}
          >
            H1
          </button>
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.blockType === 'heading' && toolbarState.level === 2 ? ' notes-tb-btn--active' : ''}`}
            title="Heading 2"
            aria-label="Heading 2"
            aria-pressed={toolbarState.blockType === 'heading' && toolbarState.level === 2}
            onClick={() => { toggleHeading(2); }}
          >
            H2
          </button>
          <span className="notes-tb-sep" />
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.bold ? ' notes-tb-btn--active' : ''}`}
            title="Bold"
            aria-label="Bold"
            aria-pressed={toolbarState.bold}
            onClick={() => { toggleInlineStyle('bold'); }}
          >
            <TextBold size={16} />
          </button>
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.italic ? ' notes-tb-btn--active' : ''}`}
            title="Italic"
            aria-label="Italic"
            aria-pressed={toolbarState.italic}
            onClick={() => { toggleInlineStyle('italic'); }}
          >
            <TextItalic size={16} />
          </button>
          <span className="notes-tb-sep" />
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.blockType === 'checkListItem' ? ' notes-tb-btn--active' : ''}`}
            title="Checklist"
            aria-label="Checklist"
            aria-pressed={toolbarState.blockType === 'checkListItem'}
            onClick={() => { toggleBlockType('checkListItem'); }}
          >
            <ListChecked size={16} />
          </button>
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.blockType === 'bulletListItem' ? ' notes-tb-btn--active' : ''}`}
            title="Bullet list"
            aria-label="Bullet list"
            aria-pressed={toolbarState.blockType === 'bulletListItem'}
            onClick={() => { toggleBlockType('bulletListItem'); }}
          >
            <ListBulleted size={16} />
          </button>
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.blockType === 'numberedListItem' ? ' notes-tb-btn--active' : ''}`}
            title="Numbered list"
            aria-label="Numbered list"
            aria-pressed={toolbarState.blockType === 'numberedListItem'}
            onClick={() => { toggleBlockType('numberedListItem'); }}
          >
            <ListNumbered size={16} />
          </button>
          <span className="notes-tb-sep" />
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.blockType === 'codeBlock' ? ' notes-tb-btn--active' : ''}`}
            title="Code block"
            aria-label="Code block"
            aria-pressed={toolbarState.blockType === 'codeBlock'}
            onClick={() => { toggleBlockType('codeBlock'); }}
          >
            <Code size={16} />
          </button>
          <button
            type="button"
            className={`notes-tb-btn${toolbarState.blockType === 'quote' ? ' notes-tb-btn--active' : ''}`}
            title="Quote"
            aria-label="Quote"
            aria-pressed={toolbarState.blockType === 'quote'}
            onClick={() => { toggleBlockType('quote'); }}
          >
            <Quotes size={16} />
          </button>
          <span className="notes-tb-stats">{wordCount} words · {readingTime} min read</span>
        </div>}
      </div>

      </fieldset>
      {/* Right: metadata panel */}
      {!hostedEditor && showMetadata && <MetadataPanel {...metadata} />}

      {buildDialogOpen && <SendToBuildDialog source={{ kind: 'note', noteId: doc.id }} onClose={() => { setBuildDialogOpen(false); }} />}
      {emailContent && <ShareEmailModal content={emailContent} onClose={() => { setEmailContent(null); }} />}
      <GitHubModal
        open={githubModalOpen}
        defaultFilePath={defaultFilePath}
        defaultCommitMessage={defaultCommitMsg}
        defaultRepo={publication?.repo ?? projects.find(project => project.id === projectId)?.githubRepos[0] ?? ''}
        published={publication !== null}
        onClose={() => { setGithubModalOpen(false); }}
        onConfirm={(repo, fp, msg) => { void handleGitHubConfirm(repo, fp, msg); }}
      />
      {githubReview && <GitHubConflictModal think={githubReview.think} github={githubReview.markdown}
        busy={githubBusy} onClose={() => { setGithubReview(null); }}
        onConfirm={(choice) => { void resolveGitHub(choice); }} />}
    </div>
  );
};
