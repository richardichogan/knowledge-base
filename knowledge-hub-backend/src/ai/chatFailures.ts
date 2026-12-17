import { AiError, AiOutputLimitError, AiTimeoutError, KnowledgeHubError, ValidationError } from '../types/errors.js';
import { HTTP_STATUS } from '../config/constants.js';
import { aiFailureCode } from './aiWorkflow.js';
import { diagramReceipt } from './diagramActionEvidence.js';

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

/** Missing receipts are ambiguous for these direct saves, not a request to try a second time. */
export function unconfirmedWrite(name: string, result: unknown, args: Record<string, unknown> = {}): boolean {
  if (!result || typeof result !== 'object') return true;
  // A confirmation card is the intended outcome: nothing changes until the user confirms it.
  if ('confirmationRequired' in result && result.confirmationRequired === true) return false;
  if ('outcomeUnknown' in result && result.outcomeUnknown === true || 'status' in result && result.status === 'unconfirmed'
    || 'partial' in result && result.partial === true) return true;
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
  if (reviewed) return 'The draft passed review, but I couldn’t confirm delivery. Check the destination before trying to save it again.';
  if (name === 'hand_off_to_specialist') return 'I couldn’t confirm that the writer started on the selected item. Check Background work before asking again.';
  const code = result && typeof result === 'object' && 'code' in result ? result.code : undefined;
  switch (code) {
    case 'CHAT_EXCLUSIONS_CHANGED': return 'The available sources changed. Check the selection before starting the draft again.';
    case 'DRAFT_SOURCE': return 'I couldn’t verify the full original, so I haven’t written a draft. Open the original or share a direct link to it.';
    case 'DRAFT_LENGTH': return 'The originals are too long to check together. Select fewer sources for this draft.';
    case 'DRAFT_REVIEW': return 'The draft didn’t pass editorial review, so I haven’t released it. Check the claims against the original before revising.';
    case 'DRAFT_INPUT': return 'I couldn’t match the brief to the selected material. Please specify the source and the kind of draft you want.';
    default: return 'I couldn’t finish writing and reviewing the draft. I haven’t released an unchecked version.';
  }
}

const normalise = (text: string): string => text.toLowerCase().replace(/[`*_"'’]/g, '').replace(/\s+/g, ' ').trim();
const DRAFT_DIAGNOSTIC = /not been read in full in this scope|read the original before drafting|(?:a selected source|the original) has not been read in full\b/i;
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
const PENDING_CLAIM = new RegExp(`${ASSERTION}(?:${TARGET}${AUXILIARY}(?: ${MODIFIER}\\w*)?|${ACTOR} ${MODIFIER}${CHANGE}\\b[^.!?]*|(?:a selected source|the original) has not been[^.!?]*)$`);
const STREAM_LOOKBACK = 256;
const MIN_DIAGNOSTIC_SUBSTRING = 8;
const FULL_READ_CLAIM = /\bi(?:ve| have)? (?:now )?(?:read|reviewed|checked|verified) (?:all|everything|(?:the |this )?(?:full|whole|entire|complete)|[^.!?\n]{1,80} in full)\b/i;

function toolBlocker(name: string, result: object, write: boolean): string {
  if ('outcomeUnknown' in result && result.outcomeUnknown === true) {
    if (name === 'publish_blog_note') return 'I couldn’t confirm whether the blog received the post. Check the blog before sending it again.';
    if (name === 'hand_off_to_specialist') return 'I couldn’t confirm whether the specialist started. Check Background work before asking again.';
    if (name === 'set_content_plan' && 'updated' in result && Array.isArray(result.updated) && result.updated.length) {
      return 'Part of the schedule was saved. Check the remaining dates before changing them again.';
    }
  }
  if ('code' in result && result.code === 'scope_mismatch' || 'status' in result && result.status === 'excluded') {
    return 'I couldn’t use that source in this chat. Check the selected sources and filters.';
  }
  return write ? 'I couldn’t confirm the requested change. Check the destination before trying it again.'
    : 'I couldn’t verify the information needed for that answer. Check the selected item or narrow the request.';
}

/** Per-turn only. A tool's diagnostic is useful to the model for repair, never a final answer. */
export class ChatToolFailures {
  private readonly details = new Set<string>();
  private readonly names = new Set<string>();
  private readonly receipts = new Set<string>();
  private readonly rejectedWrites = new Set<string>();
  private readonly failedReads = new Set<string>();
  private lastFailure = '';
  private readonly confirmedActions = new Set<string>();
  private priorPublication = false;

  get seen(): boolean { return this.lastFailure !== ''; }
  get hasRejectedWrite(): boolean { return this.rejectedWrites.size > 0; }
  get hasReceipts(): boolean { return this.receipts.size > 0; }

  private confirm(target: string, ...verbs: string[]): void {
    for (const verb of verbs) {
      this.confirmedActions.add(verb);
      this.confirmedActions.add(`${verb}:${target}`);
    }
  }

  observe(name: string, result: unknown, write: boolean, args: Record<string, unknown> = {}): void {
    if (name === 'read_note_blog_publication') this.priorPublication = false;
    if (!result || typeof result !== 'object') return;
    const target = JSON.stringify([name, args.noteId ?? args.output_id ?? args.taskId ?? args.matchTitle ?? args.subjectId ?? args.sparkId ?? args.id ?? args.url ?? args.title]);
    if (failedToolResult(result) || write && unconfirmedWrite(name, result, args)
      || 'partial' in result && result.partial === true || 'truncated' in result && result.truncated === true) {
      if (write) this.rejectedWrites.add(target);
      else if (name.startsWith('read_') || name === 'fetch_web_page') this.failedReads.add(target);
      this.names.add(name);
      for (const detail of ['error' in result && result.error, 'note' in result && result.note, 'message' in result && result.message]) {
        const message = detail && typeof detail === 'object' && 'message' in detail ? detail.message : detail;
        if (nonempty(message)) this.details.add(normalise(message));
      }
      this.lastFailure = toolBlocker(name, result, write);
      return;
    }
    if (!write) {
      if ('status' in result && result.status === 'partial' || 'nextOffset' in result && result.nextOffset != null) this.failedReads.add(target);
      else {
        this.failedReads.delete(target);
        if (name === 'read_note_blog_publication') {
          this.priorPublication = 'published' in result && result.published === true && 'runId' in result && nonempty(result.runId);
        }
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
      this.rejectedWrites.add(target);
      this.lastFailure = 'I found an existing item. I didn’t create another one.';
      return;
    }
    if ('proposed' in result && result.proposed === true && 'statusChanged' in result && result.statusChanged === false) {
      this.rejectedWrites.add(target);
      this.lastFailure = 'The task move is waiting for your review. Its status hasn’t changed.';
      return;
    }
    if (name === 'hand_off_to_specialist' && 'status' in result && result.status === 'needs_confirmation') {
      this.rejectedWrites.add(target);
      this.lastFailure = 'The specialist needs your confirmation before starting.';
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
    if (INTERNAL.test(reply) || DRAFT_DIAGNOSTIC.test(text) || this.failedReads.size > 0 && FULL_READ_CLAIM.test(text)) return true;
    if (/^done[.!]*$/.test(text) && !this.confirmedActions.size) return true;
    if (LIVE_POST.test(text) && !this.supports('published', 'post')) return true;
    for (const [, verb, target] of text.matchAll(ACTIVE_CLAIM)) {
      if (verb && !this.supports(verb, target)) return true;
    }
    for (const [claim, target, verb] of text.matchAll(PASSIVE_CLAIM)) {
      if (this.priorPublication && verb === 'published' && (target === 'post' || target === 'blog post')
        && !/\b(?:just|now)\b/.test(claim)) continue;
      if (verb && !this.supports(verb, target)) return true;
    }
    if (!this.seen) return false;
    return !text || this.hasRejectedWrite && /^done\b/.test(text)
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
      if (PENDING_CLAIM.test(normalise(text))) {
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
