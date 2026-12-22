import { AiError, AiOutputLimitError, AiTimeoutError, KnowledgeHubError, ValidationError } from '../types/errors.js';
import type { ConversationMessage } from '../types/aiContext.js';
import { HTTP_STATUS } from '../config/constants.js';
import { aiFailureCode } from './aiWorkflow.js';
import { diagramReceipt } from './diagramActionEvidence.js';
import { readsOriginal } from './dialoguePolicy.js';

const CHECK_FIRST = 'Check the chat and any changes you requested before repeating an action.';

/** Keep provider responses and internal validation instructions in diagnostics, not in chat or speech. */
export function chatFailureMessage(error: unknown): string {
  const failure = aiFailureCode(error);
  if (error instanceof AiTimeoutError || failure === 'timeout') {
    return `I took too long to finish. ${CHECK_FIRST}`;
  }
  if (error instanceof AiOutputLimitError || failure === 'response-truncated') {
    return `My reply was cut short. ${CHECK_FIRST} Try asking for one section at a time.`;
  }
  if (failure === 'source-forbidden') return 'I couldn’t access the requested material. Check which sources this chat can use.';
  if (error instanceof ValidationError && error.fields.message === 'required') return 'Enter a message before sending.';
  if (error instanceof KnowledgeHubError) {
    if (error.code === 'TURN_RUNNING') return 'A request is already running in this chat. Reopen it to follow that request.';
    if (error.code === 'WRITE_ACTION_NOT_CONFIRMED') return 'That change needs your confirmation first. I haven’t applied it.';
    if (error.code === 'CHAT_EXCLUSIONS_CHANGED') return 'The sources available to this chat changed. Check the current selection before continuing.';
    if (error.code === 'CHAT_INTERRUPTED') return `The server restarted before I could confirm the result. ${CHECK_FIRST}`;
    if (error.code === 'CHAT_EVIDENCE_INCOMPLETE') return 'I couldn’t verify enough of the requested material to give a reliable answer. Try narrowing the question to one source.';
    if (error.statusCode === HTTP_STATUS.CONFLICT) return 'The change conflicted with the current state. Reopen the item before making further edits.';
    if (error.statusCode === HTTP_STATUS.UNAUTHORISED) return 'Please sign in again and reopen this chat to check the result.';
    if (error.statusCode === HTTP_STATUS.FORBIDDEN) return 'I couldn’t access the requested material. Check which sources this chat can use.';
    if (error.statusCode === HTTP_STATUS.NOT_FOUND) return 'I couldn’t find the requested item. Check that it’s still available and selected.';
    if (error.statusCode === HTTP_STATUS.UNPROCESSABLE) return 'I couldn’t use that request as supplied. Check the selected item and the details of the request.';
  }
  if (error instanceof AiError || failure.startsWith('provider-')) {
    return `The AI service didn’t return a complete answer. ${CHECK_FIRST}`;
  }
  return `I lost track of the result before I could confirm it. ${CHECK_FIRST}`;
}

export function chatRequestError(error: unknown): KnowledgeHubError {
  console.error('[chat] Request failed:', error);
  if (error instanceof ValidationError && error.fields.message === 'required') {
    return new ValidationError(chatFailureMessage(error), { message: 'required' });
  }
  const known = error instanceof KnowledgeHubError;
  return new KnowledgeHubError(chatFailureMessage(error), known ? error.statusCode : HTTP_STATUS.INTERNAL_ERROR, known ? error.code : 'INTERNAL_ERROR');
}

/** A rejected input can be corrected. A failed connection after dispatch is not evidence of a rollback. */
export function toolException(error: unknown, fallback: string): { error: string; code: string } | { error: string; outcomeUnknown: true } {
  const message = error instanceof Error ? error.message : fallback;
  return error instanceof KnowledgeHubError && error.statusCode < HTTP_STATUS.INTERNAL_ERROR
    ? { error: message, code: error.code }
    : { error: message, outcomeUnknown: true };
}

export function failedToolResult(result: unknown): boolean {
  return typeof result === 'object' && result !== null && ('error' in result && !!result.error || 'isError' in result && result.isError === true
    || 'success' in result && result.success === false || 'ok' in result && result.ok === false
    || 'outcomeUnknown' in result && result.outcomeUnknown === true
    || 'status' in result && ['not_found', 'excluded', 'unavailable', 'failed', 'error', 'invalid_request', 'unconfirmed', 'forbidden', 'denied', 'blocked'].includes(String(result.status)));
}

const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const identified = (value: unknown, expectedId?: unknown): boolean => !!value && typeof value === 'object' && 'id' in value
  && nonempty(value.id) && (!nonempty(expectedId) || value.id === expectedId);
const needsTaskChoice = (result: object): boolean => 'ambiguous' in result && result.ambiguous === true
  || 'needsConfirmation' in result && result.needsConfirmation === true;

export function pendingConfirmation(result: object): boolean {
  return 'confirmationRequired' in result && result.confirmationRequired === true
    || 'needsConfirmation' in result && result.needsConfirmation === true
    || 'status' in result && result.status === 'needs_confirmation';
}

const recordObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A page is usable only when the supplied text accounts for the exact range the reader reports. */
export function knowledgePage(result: object): {
  content: string; version: string; startOffset: number; endOffset: number; totalChars: number; nextCursor: string | null;
} | undefined {
  if (!('status' in result) || !('record' in result) || !recordObject(result.record)
    || !('issues' in result) || !Array.isArray(result.issues) || result.issues.length
    || failedToolResult(result) || pendingConfirmation(result)
    || 'truncated' in result && result.truncated === true || 'partial' in result && result.partial === true) return;
  const { content, version, startOffset, endOffset, totalChars, nextCursor, extractionState } = result.record;
  if (extractionState !== 'complete' || !nonempty(version) || !nonempty(content)
    || nextCursor !== null && !nonempty(nextCursor)
    || typeof startOffset !== 'number' || typeof endOffset !== 'number' || typeof totalChars !== 'number'
    || ![startOffset, endOffset, totalChars].every(Number.isSafeInteger) || startOffset < 0
    || endOffset - startOffset !== content.length || endOffset > totalChars) return;
  if (endOffset === totalChars ? result.status !== 'ok' || nextCursor !== null
    : result.status !== 'partial' || !nonempty(nextCursor)) return;
  if ('coverage' in result) {
    const coverage = result.coverage;
    if (!recordObject(coverage) || coverage.complete !== (startOffset === 0 && nextCursor === null)
      || coverage.totalChars !== undefined && coverage.totalChars !== totalChars
      || coverage.returnedChars !== undefined && coverage.returnedChars !== content.length) return;
  }
  return { content, version, startOffset, endOffset, totalChars, nextCursor };
}

/** A successful tool dispatch can still return just a page, a title or an unfinished review. */
export function completeToolRead(name: string, result: object): boolean {
  if (failedToolResult(result) || pendingConfirmation(result)
    || 'partial' in result && result.partial === true || 'status' in result && result.status === 'partial'
    || 'truncated' in result && result.truncated === true || 'hasMore' in result && result.hasMore === true
    || 'nextOffset' in result && result.nextOffset != null || 'nextCursor' in result && result.nextCursor != null
    || 'coverage' in result && result.coverage && typeof result.coverage === 'object'
      && 'complete' in result.coverage && result.coverage.complete === false) return false;
  if (name === 'read_past_chat') return 'messages' in result && Array.isArray(result.messages)
    && result.messages.length > 0 && result.messages.every((message: unknown) => recordObject(message) && nonempty(message.content) && !message.truncated);
  if (name === 'fetch_web_page') return 'success' in result && result.success === true && 'truncated' in result
    && result.truncated === false && 'content' in result && nonempty(result.content);
  if (name !== 'read_knowledge_record' && !(name === 'read_diagram' && 'review' in result)) return true;
  if (!('status' in result) || result.status !== 'ok') return false;
  if ('review' in result) {
    const review = result.review;
    return !!review && typeof review === 'object' && 'complete' in review && review.complete === true
      && 'summary' in review && nonempty(review.summary)
      && !('extractionState' in review && review.extractionState !== 'complete')
      && !('readChars' in review && 'totalChars' in review && review.readChars !== review.totalChars)
      && !('issues' in review && Array.isArray(review.issues) && review.issues.length);
  }
  const page = knowledgePage(result);
  return page?.startOffset === 0 && page.nextCursor === null;
}

/** Missing receipts are ambiguous for these direct saves, not a request to try a second time. */
export function unconfirmedWrite(name: string, result: unknown, args: Record<string, unknown> = {}): boolean {
  if (!result || typeof result !== 'object') return true;
  if ('outcomeUnknown' in result && result.outcomeUnknown === true || 'status' in result && result.status === 'unconfirmed'
    || 'partial' in result && result.partial === true) return true;
  // A confirmation card is the intended outcome: nothing changes until the user confirms it.
  if ('confirmationRequired' in result && result.confirmationRequired === true) return false;
  // Explicit input rejections come back as {error} or {error, code}. A bare failure flag says nothing about rollback.
  if ('success' in result && result.success === false || 'ok' in result && result.ok === false
    || 'isError' in result && result.isError === true || 'status' in result && ['failed', 'error', 'unavailable'].includes(String(result.status))) {
    return !('code' in result && ['VALIDATION_ERROR', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT'].includes(String(result.code)));
  }
  if (failedToolResult(result)) return false;
  if (name === 'hand_off_to_specialist') {
    if (!('status' in result)) return true;
    if (result.status === 'needs_confirmation') return !('message' in result && nonempty(result.message));
    const jobId = 'jobId' in result && nonempty(result.jobId);
    if (['confirmed', 'resumed', 'cancelled'].includes(String(result.status))) return !jobId;
    return !(['started', 'already_running'].includes(String(result.status)) && (jobId
      || 'job' in result && result.job && typeof result.job === 'object' && 'jobId' in result.job && nonempty(result.job.jobId)
      || 'assignment' in result && identified(result.assignment)));
  }
  if (name === 'save_output') return !('saved' in result && result.saved === true && 'output_id' in result && nonempty(result.output_id)
    && (!nonempty(args.output_id) || result.output_id === args.output_id)
    && 'version' in result && typeof result.version === 'number' && Number.isSafeInteger(result.version) && result.version > 0);
  if (name === 'create_note_draft' || name === 'update_note') {
    return !('success' in result && result.success === true && 'note' in result && identified(result.note, args.noteId));
  }
  if (name === 'create_task' || name === 'update_task') {
    if (name === 'update_task' && needsTaskChoice(result)) return false;
    if ('proposed' in result && result.proposed === true && 'statusChanged' in result && result.statusChanged === false) return false;
    return !('success' in result && result.success === true && 'task' in result && identified(result.task, args.taskId));
  }
  if (name === 'create_spark') return !('created' in result && result.created === true && 'spark' in result && identified(result.spark));
  if (name === 'update_spark') return !('success' in result && result.success === true && 'spark' in result && identified(result.spark, args.sparkId));
  if (name === 'publish_blog_note') return !('status' in result && (result.status === 'published' || result.status === 'draft')
    && (args.status === undefined || result.status === args.status));
  if (name.startsWith('update_podcast_')) return !('saved' in result && result.saved === true);
  if (name === 'replace_podcast_youtube_link') return !('revision' in result && Number.isSafeInteger(result.revision));
  return false;
}

export function draftFailureMessage(name: string, result: unknown, reviewed: boolean): string {
  const code = result && typeof result === 'object' && 'code' in result ? result.code : undefined;
  const outcomeUnknown = Boolean(result && typeof result === 'object' && 'outcomeUnknown' in result && result.outcomeUnknown);
  if (name === 'draft_public_content' && code === 'NOTE_REVISION_CHANGED') return 'The source Script changed while I was writing. I haven’t released the post.';
  if (name === 'propose_note_edit' && result && typeof result === 'object' && !outcomeUnknown) {
    if (code === 'NOTE_REWRITE_SCOPE') return 'The note is unchanged. Your message wasn’t read as approving a replacement of the whole note, so the editor rejected that proposal before anything was queued. Say “replace the whole note” to confirm, or tell me which section to change.';
    if (code === 'NOTE_REVISION_CHANGED') return 'The note changed while I was writing. I didn’t queue the edit against the newer revision.';
    if (failedToolResult(result)) {
      const reason = 'error' in result && typeof result.error === 'string' ? result.error.replace(/\s*No edits (?:were )?(?:queued|proposed)\.?/i, '').trim() : '';
      return `I couldn’t queue that edit${reason ? `: ${reason}` : ''}. The note is unchanged; tell me which passage to change if I picked the wrong place.`;
    }
  }
  if (reviewed) {
    return !outcomeUnknown && failedToolResult(result) ? 'The draft passed review, but the save was rejected, so nothing changed.'
      : 'The draft passed review, but I couldn’t confirm delivery. Check the destination before trying to save it again.';
  }
  if (name === 'hand_off_to_specialist') return 'I couldn’t confirm that the writer started on the selected item. Check Background work before asking again.';
  switch (code) {
    case 'CHAT_EXCLUSIONS_CHANGED': return 'The available sources changed. Check the selection before starting the draft again.';
    case 'DRAFT_SOURCE': return 'I couldn’t verify the full original, so I haven’t written a draft. Open the original or share a direct link to it.';
    case 'DRAFT_LENGTH': return 'The originals are too long to check together. Select fewer sources for this draft.';
    case 'DRAFT_REVIEW': return 'The draft didn’t pass editorial review, so I haven’t released it. Check the claims against the original before revising.';
    case 'DRAFT_QUOTE': return 'I couldn’t verify the wording I passed to the writer against your original messages. I haven’t saved a draft.';
    case 'DRAFT_EMPTY': return 'I couldn’t find original text to draft from in the available material. I haven’t saved a draft.';
    case 'DRAFT_INPUT': return 'I couldn’t prepare the brief for the writer. I haven’t saved a draft.';
    case 'DRAFT_REF': return 'I didn’t save it, because the copy wasn’t the exact reviewed draft. Nothing changed.';
    default: return 'I couldn’t finish writing and reviewing the draft. I haven’t released an unchecked version.';
  }
}

/** A clarification about a failed attempt is not a second commission or a way around review. */
export function draftClarification(reason: NonNullable<ConversationMessage['incompleteDraft']>): string {
  switch (reason) {
    case 'quote': return 'I passed wording to the writer that I couldn’t verify against your exact words. The problem was my handoff, not your brief.';
    case 'review': return 'The writer produced a draft, but it didn’t pass the independent review. I haven’t substituted an unchecked version.';
    case 'not-queued': return 'The proposal was rejected before it reached the editor. That attempt didn’t change the note and isn’t still running.';
    default: return 'I couldn’t confirm delivery of a reviewed draft. I haven’t retried the work or changed anything in response to your question.';
  }
}

const normalise = (text: string): string => text.toLowerCase().replace(/[`*_"'’]/g, '').replace(/\s+/g, ' ').trim();
const DRAFT_DIAGNOSTIC = /not been read in full in this scope|read the original before drafting|(?:a selected source|the original) has not been read in full\b|quote the users? substantive source material|specify a public draft format|no readable source or original user material|use the exact draft ?ref\b/i;
const INTERNAL = /\[\[draft:|\bdraftRef\b|\btool_call_id\b|AI layer error:|^\s*\{[\s\S]*"error"\s*:|\b(?:TypeError|ReferenceError|SyntaxError|ValidationError):|\bat [\w.]+ \(.+:\d+:\d+\)/i;
const CHANGE = '(saved|published|sent|scheduled|updated|created|applied|completed|deleted|moved)';
const TARGET = '(?:(?:(?:the|your|this|that|a|an) )?(?:(?:new|open|current) )?(?:think )?(task|note|blog post|linkedin post|bluesky post|post|output|campaign|script|content plan|spark|diagram|email|message|change|edit)s?|it|they|them|(?:this|that)(?=[.!;,]|$| (?:to|in|as|on|for)\\b))';
const MODIFIER = '(?:(?:now|just|already|successfully) ){0,2}';
// Start at an assertion, not inside "if ...", "did I ..." or "I can't confirm whether ...".
const ASSERTION = '(?:^|[.!?:;,–—] |\\b(?:and|but) )(?:[-•] )?(?:(?:yes|done|i can confirm(?: that)?) )?';
const ACTOR = '(?:i|we)(?:ve| have)?';
const AUXILIARY = `(?: (?:was|were|is|are|(?:has|have) ${MODIFIER}been)|s(?: been)?)`;
const ACTIVE_CLAIM = new RegExp(`${ASSERTION}(?:${ACTOR} )?${MODIFIER}${CHANGE}(?: ${TARGET}\\b|(?=[.!;,]|$| (?:to|in|as|on|for)\\b))(?!\\?)`, 'g');
const PASSIVE_CLAIM = new RegExp(`${ASSERTION}${TARGET}(?:${AUXILIARY}|(?= \\w+(?:[.!;,]|$))) ${MODIFIER}${CHANGE}\\b(?!\\?)`, 'g');
const LIVE_POST = new RegExp(`${ASSERTION}(?:the |your |this )?(?:blog )?post(?: is|s) ${MODIFIER}live\\b(?!\\?)`);
const REWRITE_SUBJECT = '(?:(?:the|your|this|that) )?(?:(?:note|post|article|newsletter|draft) )?(?:rewrite|redraft|revision|note edit|draft)';
const RUNNING_REWRITE = new RegExp(`${ASSERTION}(?:${REWRITE_SUBJECT}(?: is|s) (?:still |currently |already |now )?(?:running|in progress|under ?way|being (?:written|rewritten|applied))|(?:im|i am) (?:still |currently )?(?:rewriting (?:it|this|the (?:note|post|newsletter))|working on ${REWRITE_SUBJECT}))\\b(?!\\?)`);
const PENDING_REWRITE = new RegExp(`${ASSERTION}(?:${REWRITE_SUBJECT}(?: is|s)|(?:im|i am) (?:still |currently )?(?:rewriting|working on))(?: [a-z]*){0,4}$`);
const PENDING_CLAIM = new RegExp(`${ASSERTION}(?:${TARGET}${AUXILIARY}(?: ${MODIFIER}\\w*)?|${ACTOR} ${MODIFIER}${CHANGE}\\b[^.!?]*|(?:a selected source|the original) has not been[^.!?]*)$`);
const STREAM_LOOKBACK = 256;
const MIN_DIAGNOSTIC_SUBSTRING = 8;
const FULL_READ_CLAIM = /\bi(?:ve| have)? (?:now )?(?:read|reviewed|checked|verified) (?:all|everything|(?:the |this )?(?:full|whole|entire|complete)|[^.!?\n]{1,80} in full)\b/i;
const DRAFT_FAILURE_CODES = new Set(['NOTE_REVISION_CHANGED', 'CHAT_EXCLUSIONS_CHANGED', 'DRAFT_SOURCE', 'DRAFT_LENGTH', 'DRAFT_REVIEW',
  'DRAFT_QUOTE', 'DRAFT_EMPTY', 'DRAFT_INPUT', 'DRAFT_REF']);

function toolBlocker(name: string, result: object, write: boolean, args: Record<string, unknown> = {}): string {
  if ('outcomeUnknown' in result && result.outcomeUnknown === true) {
    if (name === 'publish_blog_note') return 'I couldn’t confirm whether the blog received the post. Check the blog before sending it again.';
    if (name === 'hand_off_to_specialist') return 'I couldn’t confirm whether the specialist started. Check Background work before asking again.';
    if (name === 'set_content_plan' && 'updated' in result && Array.isArray(result.updated) && result.updated.length) {
      return 'Part of the schedule was saved. Check the remaining dates before changing them again.';
    }
    // The write may have landed; say so and name it, or the user retries and gets a duplicate they cannot identify.
    if (name === 'create_note_draft' || name === 'update_note') {
      const kind = args.contentType === 'script' ? 'Script' : 'note';
      const title = nonempty(args.title) ? ` “${args.title.trim().replace(/\s+/g, ' ').slice(0, 120)}”` : '';
      return `I couldn’t confirm whether the ${kind}${title} was saved. It may have been, so check Think for it before trying again to avoid a duplicate.`;
    }
    if (write) return 'I couldn’t confirm whether the change went through. It may have, so check the destination before trying again.';
  }
  if ('code' in result && result.code === 'scope_mismatch' || 'status' in result && result.status === 'excluded') {
    return 'I couldn’t use that source in this chat. Check the selected sources and filters.';
  }
  // A failed draft or an altered draftRef has a specific, accurate explanation; never the generic "couldn't verify".
  // A blocked or uncoded call (for example a draft attempted when nothing was commissioned) keeps the generic wording.
  const code = 'code' in result && typeof result.code === 'string' ? result.code : '';
  if (name === 'draft_public_content' ? DRAFT_FAILURE_CODES.has(code) : code === 'DRAFT_REF') return draftFailureMessage(name, result, false);
  return write ? 'I couldn’t confirm the requested change. Check the destination before trying it again.'
    : 'I couldn’t verify the information needed for that answer. Check the selected item or narrow the request.';
}

const TASK_PLACES: Record<string, string> = { inbox: 'is already in your Inbox', backlog: 'is already in your Backlog',
  'in-progress': 'is already in progress', blocked: 'already exists and is blocked', waiting: 'already exists and is waiting',
  completed: 'already exists and is marked complete' };

/** Names the item that already exists and where it is, so the user can find it rather than guess. */
function existingItemReport(name: string, result: object): { target: string; message: string } {
  const task = 'task' in result && result.task && typeof result.task === 'object' ? result.task : undefined;
  if (name === 'create_task' || task) {
    const title = task && 'title' in task && nonempty(task.title) ? `“${task.title}”` : 'That task';
    const status = task && 'status' in task && typeof task.status === 'string' ? task.status : '';
    return { target: 'task', message: `${title} ${TASK_PLACES[status] ?? 'already exists'}, so I didn’t add it again.` };
  }
  const note = 'note' in result && result.note && typeof result.note === 'object' ? result.note : undefined;
  const title = note && 'title' in note && nonempty(note.title) ? `“${note.title}”` : 'That note';
  return { target: 'note', message: `${title} already exists in Think, so I didn’t create another copy or overwrite it.` };
}

/** Per-turn only. A tool's diagnostic is useful to the model for repair, never a final answer. */
export class ChatToolFailures {
  constructor(private readonly rewriteRunning: () => boolean = () => false) {}

  private readonly details = new Set<string>();
  private readonly names = new Set<string>();
  private readonly receipts = new Set<string>();
  private readonly rejectedWrites = new Set<string>();
  /** Requested records that already existed: nothing was written, but nothing failed either. */
  private readonly existing = new Set<string>();
  private readonly failedReads = new Set<string>();
  private readonly pages = new Map<string, { version: string; total: number; next: number; cursor: string }>();
  private lastFailure = '';
  private readonly confirmedActions = new Set<string>();
  private priorPublication = false;

  get seen(): boolean { return this.lastFailure !== ''; }
  get hasRejectedWrite(): boolean { return this.rejectedWrites.size > 0; }
  get hasReceipts(): boolean { return this.receipts.size > 0; }
  /** What this turn's tools confirmed, and the latest blocker, for a structured repair message. */
  get evidence(): { confirmed: string[]; blocker?: string } {
    return { confirmed: [...this.receipts], ...(this.lastFailure && { blocker: this.lastFailure }) };
  }

  private confirm(target: string, ...verbs: string[]): void {
    for (const verb of verbs) {
      this.confirmedActions.add(verb);
      this.confirmedActions.add(`${verb}:${target}`);
    }
  }

  /** The reader's coverage flag describes one page, not the sequence actually supplied to this turn. */
  private finalPage(target: string, result: object, cursor: unknown): boolean {
    const prior = this.pages.get(target);
    this.pages.delete(target);
    const page = knowledgePage(result);
    if (!page) return false;
    const { version, startOffset, endOffset, totalChars, nextCursor } = page;
    if (startOffset && (!prior || prior.next !== startOffset || prior.version !== version || prior.total !== totalChars || prior.cursor !== cursor)) return false;
    if (nonempty(nextCursor) && nextCursor !== cursor) {
      this.pages.set(target, { version, total: totalChars, next: endOffset, cursor: nextCursor });
    }
    return startOffset > 0 && nextCursor === null;
  }

  resetReadCoverage(): void {
    this.pages.clear();
    this.failedReads.clear();
    this.priorPublication = false;
  }

  observe(name: string, result: unknown, write: boolean, args: Record<string, unknown> = {}): 'read' | void {
    if (name === 'read_note_blog_publication') this.priorPublication = false;
    if (!result || typeof result !== 'object') return;
    const target = JSON.stringify([name, name === 'read_knowledge_record' ? [args.kind, args.outputVersion] : undefined,
      args.noteId ?? args.output_id ?? args.taskId ?? args.matchTitle ?? args.subjectId ?? args.sparkId ?? args.id ?? args.sessionId ?? args.url ?? args.title]);
    if (failedToolResult(result) || write && unconfirmedWrite(name, result, args)
      || 'partial' in result && result.partial === true || 'truncated' in result && result.truncated === true) {
      this.pages.delete(target);
      if (write) this.rejectedWrites.add(target);
      else if (readsOriginal(name)) this.failedReads.add(target);
      this.names.add(name);
      for (const detail of ['error' in result && result.error, 'note' in result && result.note, 'message' in result && result.message]) {
        const message = detail && typeof detail === 'object' && 'message' in detail ? detail.message : detail;
        if (nonempty(message)) this.details.add(normalise(message));
      }
      this.lastFailure = toolBlocker(name, result, write, args);
      return;
    }
    if (!write) {
      if (name === 'read_note_blog_publication') {
        this.priorPublication = completeToolRead(name, result) && 'published' in result && result.published === true
          && 'runId' in result && nonempty(result.runId);
        return;
      }
      if (!readsOriginal(name)) return;
      const covered = name === 'read_knowledge_record' && this.finalPage(target, result, args.cursor);
      if (!covered && !completeToolRead(name, result)) this.failedReads.add(target);
      else {
        this.failedReads.delete(target);
        return 'read';
      }
      return;
    }
    if (name === 'update_task' && needsTaskChoice(result)) {
      this.rejectedWrites.add(target);
      if ('message' in result && nonempty(result.message)) this.details.add(normalise(result.message));
      this.lastFailure = 'I need to know which task you meant before I can change it. Please give me its exact title.';
      return;
    }
    if ('duplicate' in result && result.duplicate === true || 'alreadyExists' in result && result.alreadyExists === true) {
      const { target: kind, message } = existingItemReport(name, result);
      this.existing.add(kind);
      this.lastFailure = message;
      return;
    }
    if ('proposed' in result && result.proposed === true && 'statusChanged' in result && result.statusChanged === false) {
      this.rejectedWrites.add(target);
      this.lastFailure = 'The task move is waiting for your review. Its status hasn’t changed.';
      return;
    }
    if (pendingConfirmation(result)) {
      this.rejectedWrites.add(target);
      this.lastFailure = name === 'hand_off_to_specialist' ? 'The specialist needs your confirmation before starting.'
        : 'This action is waiting for your confirmation. It hasn’t been applied.';
      return;
    }
    this.rejectedWrites.delete(target);
    if (name === 'hand_off_to_specialist' && 'status' in result && (result.status === 'cancelled' || result.status === 'confirmed')) {
      this.receipts.add(result.status === 'cancelled' ? 'The research job was cancelled.' : 'The research confirmation was recorded.');
      return;
    }
    if ('status' in result && (result.status === 'started' || result.status === 'already_running' || result.status === 'resumed')) {
      this.receipts.add('Work is running in the background, but it isn’t finished yet.');
      return;
    }
    if ('proposed' in result) return;
    if (diagramReceipt(name, result)) {
      this.confirm('diagram', 'saved', name === 'create_diagram' ? 'created' : 'updated');
      this.receipts.add('I saved the diagram.');
    } else if (name === 'publish_blog_note' && 'status' in result) {
      const published = result.status === 'published';
      this.receipts.add(published ? 'The blog post was published.' : 'The post was saved as a draft, not published.');
      if (published) this.confirm('post', 'published');
      this.confirm('post', 'saved');
    } else if (name === 'set_content_plan' && 'updated' in result && Array.isArray(result.updated) && result.updated.length) {
      if (args.podcastDate || args.newsletterDate) this.confirm('content plan', 'scheduled');
      this.confirm('content plan', 'updated');
      this.receipts.add('The content plan was updated.');
    } else if (name === 'create_spark' || name === 'update_spark') {
      this.confirm('spark', 'saved', name === 'create_spark' ? 'created' : 'updated');
      this.receipts.add('I saved the Spark.');
    } else if ('saved' in result && result.saved === true || 'success' in result && result.success === true) {
      if (name === 'save_output') {
        this.confirm('output', 'saved', args.output_id ? 'updated' : 'created');
        this.receipts.add('I saved the output.');
      } else if (name === 'create_note_draft' || name === 'update_note') {
        this.confirm('note', 'saved', name === 'create_note_draft' ? 'created' : 'updated');
        this.receipts.add('I saved the Think note.');
      } else if (name === 'create_task' || name === 'update_task') {
        this.confirm('task', 'saved', name === 'create_task' ? 'created' : 'updated');
        this.receipts.add('I saved the task.');
      } else if (name.startsWith('update_podcast_')) {
        this.confirm(name === 'update_podcast_script' ? 'script' : 'campaign', 'saved', 'updated');
        this.receipts.add('I saved the episode changes.');
      } else if ('saved' in result && result.saved === true) {
        this.confirm(name.endsWith('_email_draft') ? 'email' : 'change', 'saved', name.startsWith('create_') ? 'created' : 'updated');
        this.receipts.add('An earlier change was saved.');
      }
    }
  }

  private supports(verb: string, target?: string): boolean {
    if (this.hasRejectedWrite) return false;
    if (target === 'blog post') target = 'post';
    const specific = target && target !== 'change' && target !== 'edit';
    return this.confirmedActions.has(specific ? `${verb}:${target}` : verb);
  }

  exposesDiagnostic(reply: string): boolean {
    const text = normalise(reply.replace(/^\s*(?:#{1,6}|>)\s+/gm, '').replace(/\n\s*\n/g, '. '));
    if (RUNNING_REWRITE.test(text) && !this.rewriteRunning()) return true;
    if (INTERNAL.test(reply) || DRAFT_DIAGNOSTIC.test(text) || this.failedReads.size > 0 && FULL_READ_CLAIM.test(text)) return true;
    if (/^done[.!]*$/.test(text) && !this.confirmedActions.size) return true;
    if (LIVE_POST.test(text) && !this.supports('published', 'post')) return true;
    for (const [, verb, target] of text.matchAll(ACTIVE_CLAIM)) {
      if (verb && !this.supports(verb, target)) return true;
    }
    for (const [claim, target, verb] of text.matchAll(PASSIVE_CLAIM)) {
      if (this.priorPublication && verb === 'published' && (target === 'post' || target === 'blog post')
        && !/\b(?:just|now)\b/.test(claim)) continue;
      // "It was already created" is true of a record the tool reported as existing; "I created it" is not.
      if (/\balready\b/.test(claim) && (verb === 'created' || verb === 'saved')
        && (target ? this.existing.has(target) : this.existing.size > 0)) continue;
      if (verb && !this.supports(verb, target)) return true;
    }
    if (!this.seen) return false;
    return !text || (this.hasRejectedWrite || this.existing.size > 0) && /^done\b/.test(text)
      || [...this.names].some(name => name.includes('_') && reply.toLowerCase().includes(name))
      || [...this.details].some(detail => text === detail || detail.length >= MIN_DIAGNOSTIC_SUBSTRING && text.includes(detail));
  }

  /** Don't let a claim split across provider chunks reach speech before the final reply gate. */
  liveDeltas(emit: (delta: string) => void): (delta: string) => void {
    let recent = '';
    let pending = '';
    let held = false;
    return delta => {
      if (held) return;
      const next = pending + delta;
      const text = recent + next;
      if (this.exposesDiagnostic(text)) {
        held = true;
        return;
      }
      // A partial verb isn't a verdict. Release ambiguous prose together once the next words disambiguate it.
      if (PENDING_CLAIM.test(normalise(text)) || PENDING_REWRITE.test(normalise(text))) {
        if (next.length > STREAM_LOOKBACK) held = true;
        else pending = next;
        return;
      }
      emit(next);
      recent = text.slice(-STREAM_LOOKBACK);
      pending = '';
    };
  }

  report(reason = this.lastFailure || 'I couldn’t confirm that result. Check the requested item before repeating an action.'): string {
    return [...this.receipts, reason].filter(Boolean).join(' ');
  }
}
