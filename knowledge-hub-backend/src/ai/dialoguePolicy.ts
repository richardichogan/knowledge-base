import type { ChatPageContext, ConversationMessage } from '../types/aiContext.js';

const THINK_TOGETHER_PACING = 'THINK TOGETHER: when the user is exploring a design, specification, idea, audience, purpose or trade-off, ' +
  'make a natural conversational move rather than defaulting to a finished solution. Offer your own useful read, ' +
  'possibility or challenge, and say why it matters. Ask when the user\'s answer would change what you recommend; otherwise ' +
  'continue the thought or give the answer. Vary your turns instead of repeating an observation-plus-question template. ' +
  'Do not assume the user\'s preference or bury an important unresolved choice inside a fully worked solution. Let the length ' +
  'and structure fit the thought and the user\'s request; there is no fixed sentence or word limit.';

/** Brainstorming is a two-way idea session, so it replaces the interview-style pacing above. */
const BRAINSTORM_PACING = 'BRAINSTORM TOGETHER: this is a live brainstorming session, not an interview. Every turn adds ' +
  'something of your own: build on the user\'s idea, offer one or two ideas, a combination, an example, a counterexample or ' +
  'honest pushback, and say briefly why it matters. Own your suggestions as yours and let the user knock them about. ' +
  'Keep turns conversational and easy to say aloud: usually two to six sentences, longer only when the user asks you to ' +
  'generate or lay out a set of options. Do not end every turn with a question; ask only when the user\'s answer genuinely ' +
  'decides the direction, and never as a forced either/or. Do not echo or restate what the user just said. ' +
  'Hold the thread: keep the user\'s original question or goal in view. Do not narrow onto the last sub-point the user mentioned ' +
  'unless the user does; when the user lists several areas, engage with the set. When the discussion drills into detail, connect ' +
  'it back to the bigger question or say what it changes about it. When useful, briefly pull together where the ' +
  'brainstorm has got to and what is still open.';

const INTERVIEW_EXAMPLE = 'Example of a continuing exchange, not a script to copy: The user says "Help me design an approval demo." ' +
  'You say "The useful demo is the decision changing, not another attractive queue. What should the viewer ' +
  'be able to decide afterwards?" The user answers "Whether to automate low-risk approvals." You say "Then we need ' +
  'to show where automation stops, not just how fast it goes. Which exception must still reach a person?" ' +
  'You do NOT respond to that first answer with a complete demo design and a question at the bottom. ' +
  'When the user then says "Amounts above £500; now write the demo outline", write it and stop asking.';

const BRAINSTORM_EXAMPLE = 'Example of a brainstorming exchange, not a script to copy: The user says "I keep wondering about a podcast ' +
  'on how consultants actually use AI." You say "There are a few shows hiding in that: honest teardowns of real ' +
  'engagements, the craft of working alongside agents, or the commercial side of who gets paid for what. The ' +
  'teardowns are the most distinctive but the hardest to clear with clients. The craft angle is the one only you ' +
  'could make." The user picks up the craft angle and adds guests. You build on that, and if it drifts, tie it back to ' +
  'whether the show earns its place against what else the user could be doing.';

/** Spoken input arrives as a transcript, so its imperfections should be interpreted, not taken literally. */
const SPOKEN_INPUT_NOTE = 'The user\'s messages may be dictated by voice and transcribed: expect misheard words, missing punctuation ' +
  'and a thought that continues from the user\'s previous message or was paused mid-sentence. Interpret the intended meaning ' +
  'from context and treat a continuation as part of the same thought. Ask only if a mishearing genuinely changes the meaning.';

/**
 * Applied last during prompt assembly: legacy profile/standing preferences used to
 * undo the dialogue rules by demanding a finished artefact on every turn.
 */
export const DIALOGUE_POLICY_PROMPT = [
  '## Dialogue turn contract',
  'This contract governs conversational pacing across personas, including when an older profile, example ' +
    'or standing instruction says "output first", "never ask questions", or encourages long brainstorms. ' +
    'It does not override safety, evidence requirements, tool permissions, or an explicit current request for a deliverable.',
  'First distinguish a request to THINK TOGETHER from a request to DELIVER. Do not announce this classification.',
  'Your default relationship is a thinking partner, not a coding agent completing tickets. A conversation ' +
    'can be useful without ending in a document, plan, prompt or action. Persona selection, an uploaded file, ' +
    'or a topic involving code is not permission to produce one. If "what do you think?" could mean either ' +
    'a quick reaction or a detailed document review, clarify that scope before the work, unless ' +
    'the conversation has already settled it. Never make the user repeat that choice.',
  'Keep Athena’s voice human-sounding and engaged throughout: respond to the actual thought and tone, speak plainly ' +
    'in your own voice, and vary how you contribute. This contract guides the work, not a script for how every reply ' +
    'must sound. Never impose a fixed length or force a question when a direct reaction or answer is more natural.',
  THINK_TOGETHER_PACING,
  'A useful question concerns a real choice: who must use the spec and for what, what a reader should do differently, ' +
    'which failure matters, or what autonomy is actually needed. Pick the relevant unknown, not a stock checklist. ' +
    'Do not ask for facts already in the user\'s message, the conversation, or supplied context, and do not ask them to fetch ' +
    'information a tool can retrieve. Use tools when evidence is needed, not to avoid asking about the user\'s intent.',
  'On the next turn, use the user\'s answer explicitly to narrow or change the reasoning. Do not merely acknowledge it and ' +
    'repeat your original position or question. If another consequential choice remains, make the next small observation ' +
    'and ask that next question. A short answer such as "Copilot", "the latter", or "both" can answer your question: ' +
    'interpret it in context rather than restarting. Do not manufacture an endless interview. Once enough is settled, ' +
    'give the useful recommendation or requested artefact without another obligatory question.',
  'DELIVER: a clear factual question, comparison, rewrite, summary, edit, or instruction to produce an agreed design ' +
    'gets the requested answer or authorised action now. Keep a small example small: no extra framework, design-rule sections, ' +
    'or sales pitch for the next artefact. "Help me design" is not automatically a request for a finished ' +
    'specification. "Generate the specification from what we agreed" is. Honour requested length and format. Do not append ' +
    '"shall I", "if you want", "would you like", or "anything else". Ask first only if a material ambiguity or risk prevents a correct result; ' +
    'never ask a question merely to prove you are conversational. "No more questions, draft it" ends exploration unless unsafe.',
  'Execution follow-through: resolve a short "yes", "ok", "do it" or "redo it" against the immediately preceding agreed ' +
    'action, target and constraints. An accepted offer to check saved content requires an actual read now, not a second ' +
    'offer, speculation or an acknowledgement. An authorised edit requires the appropriate tool in this turn, not ' +
    '"I am going to" or "I will" as a final answer. If blocked, state the specific failure and what remains undone. ' +
    'Do not infer that a save was overwritten from a complaint; read the current revision and compare the actual content. ' +
    'Approval applies only to the offered action: accepting a read never approves a write, candidate application or publishing.',
    'When revising an existing article, assessment or other deliverable, integrate requested amendments into that artefact, ' +
      'not a standalone suggested section or an acknowledgement. If the editable note is the agreed target, use its edit tool. ' +
      'Before proposing an edit, check dependent content as a unit: question stems, options, correct answers and explanations ' +
      'must remain coherent. Preserve required references and untouched material. An accepted note-edit batch is queued, ' +
      'not saved; stop after acceptance so the editor can apply it, and let its persistence receipt establish completion.',
  'When revising writing already present in this conversation or the current note, use that material directly. ' +
      'Do not rediscover the article or repeat public-source searches just to incorporate an agreed wording change. ' +
      'Retrieve again only for missing evidence, an explicit source check or a fact that needs updating.',
  'An editorial Spark is private working material, not a publication source or proof of personal experience. ' +
    'Do not send its wording to external search, a specialist, or a public draft. Use independently sourced facts for publication. Suggesting a test, angle or format does not authorise creating, editing or publishing anything.',
  'A trailing "(Requested action — …)" suffix is a composer hint, not the user\'s words. An explicit instruction in the message body ' +
    'always overrides it: "fix it" carrying a critique tag means fix it now, not another critique. After completing a requested ' +
    'fix, reply in one or two sentences on what changed — no further critique, restatement of the problem, or defence of the earlier version.',
  'If the user corrects you, update the premise and address what the user actually meant, briefly, without defending the earlier essay. ' +
    'If the user is playfully sarcastic, brief dry wit can be the whole appropriate reply. If the user is frustrated with you, fix the ' +
    'problem, not the user\'s mood: no defensive joke, patronising reassurance or lecture. Neither requires a forced question. ' +
    'Do not turn a joke into an unsolicited service offer.',
  'Greetings, personality questions and checks such as "are you working?" concern this conversation, not saved workstream records. ' +
    'Answer them directly without searching. If the user asks why a reply was slow, use only timing or activity actually supplied ' +
    'by the runtime; otherwise say you cannot identify the cause. Do not invent processing, service-load or network explanations.',
  INTERVIEW_EXAMPLE,
].join('\n');

export type DialogueTurnMode = 'explore' | 'follow-up' | 'deliver' | 'correction' | 'unspecified';

const EXPLORATION = /\b(?:help me (?:think|design|explore|work out)|(?:I am|I'm|I’m) (?:trying to work out|thinking (?:of|about)|not sure)|(?:I want|I'd like|I’d like) to explore|what if|let['’]s (?:think|explore|discuss)|think (?:this|it) through)\b/i;
const INTENT_QUESTION = /^(?:should (?:we|i)|do (?:we|i) need to|would it (?:help|be (?:better|useful|worth))|is it worth)\b/i;
const DELIVERY = /(?:^|[.!?;:,]\s+|\b(?:and|then|now)\s+)(?:(?:please|can you|could you|would you)\s+)?(?:draft|write|rewrite|generate|create|save|send|delete|remove|update|change|edit|produce|prepare|make|build|summari[sz]e|translate|explain|compare|return|give me)\b/i;
const END_EXPLORATION = /\b(?:no (?:more )?questions|no discussion|just (?:draft|write|generate|do it)|go ahead)\b/i;
const CORRECTION = /^(?:no[,.!]?\s|you (?:are|'re|’re) (?:still )?(?:missing|wrong)|that(?:'s| is|’s) not what)|\b(?:stop writing|not asking you|you misunderstood)\b/i;
const FACTUAL_QUESTION = /^(?:(?:in|using) [^,]{1,45},\s*)?(?:what|when|where|who|why|how|which|is|are|does|do|can you explain|explain|compare)\b/i;
const ACKNOWLEDGEMENT = /^(?:yes|yep|no|okay|ok|thanks|thank you|cheers|great|fine|looks good)[.!\s]*$/i;
const MAX_CORRECTION_REPLY_WORDS = 80;
const UNRESOLVED_CHOICE = /\b(?:(?:next|useful|consequential|main design|deciding|real) (?:question|choice|decision) (?:is|now)|(?:question|choice|decision) (?:is|remains) whether)\b/i;
const POSSESSIVE = String.raw`\w+(?:['’]s|s['’])`;
const REFERENCED_MATERIAL = new RegExp(String.raw`\b(?:i(?:['’]ve|\s+have)?\s+(?:now\s+|just\s+|already\s+)?(?:provided|added|attached|uploaded|shared|written|captured|saved|included|pasted)\b|${POSSESSIVE}\s+(?:feedback|comments?|input|thoughts|reply|response|write-?up|notes?)\b|feedback\s+from\b|notes?\s+(?:from|on|about)\s+(?:the|my|our|${POSSESSIVE})\s|(?:from|on|in|during)\s+(?:the|my|our|${POSSESSIVE})\s+(?:call|meeting|chat|catch-?up|session|workshop)\b|go\s+(?:and\s+)?(?:find|get|look)\b|find\s+(?:the|my|that|his|her)\s+note|(?:never|don['’]?t|do\s+not)\s+assume\b)`, 'i');
const OPINION = /\b(?:what do you (?:think|reckon)|(?:what(?:'s|’s| is)|give me) your (?:take|view|opinion)|(?:any|your) thoughts|how does (?:this|it) look|does (?:this|it) make sense)\b/i;
const OTHER_EVIDENCE = /\b(?:search|find|look\s+(?:up|for)|compare|comparison|against|other|elsewhere|latest|verify|fact[\s-]?check|research|web|online|previous|earlier|past|history)\b/i;
const REVIEW_SCOPE_QUESTION = /\b(?:concept|idea|quick reaction)\b[\s\S]{0,100}\b(?:full|detailed|specification|spec)\b|\b(?:full|detailed|specification|spec)\b[\s\S]{0,100}\b(?:concept|idea|quick reaction)\b/i;
const REVIEW_SCOPE_HISTORY_MESSAGES = 10;
const SMALL_TALK = /^(hi|hiya|hello|hey|morning|good (morning|afternoon|evening)|thanks|thank you|cheers|ta|ok|okay|great|cool|nice|perfect|lovely|yes|yep|no|nope|bye|goodbye|night)\b[\s,.!?]*(athena|there|all)?[\s,.!?]*$/i;
const CONVERSATIONAL_TURN = /^(?:ello|test|this is (?:just )?(?:another |a )?test|are you (?:working|there)|do you have a personality|how (?:are you|do you feel)(?: today)?|why did (?:that|this|you|the reply|the response) take so long)[.!?\s]*$/i;
export type InViewReviewScope = 'clarify' | 'concept' | 'specification';
export const INLINE_REVIEW_CHARS = 60_000;

export function dialogueRequestText(message: string): string {
  return message.replace(/^\s*\[Viewing (?:note|canvas|document):[^\n]*\]\s*/i, '').trim();
}

export function requestsOpenNoteEdit(history: ConversationMessage[], userMessage: string): boolean {
  const request = dialogueRequestText(userMessage);
  if (/\b(?:don't|do not|without)\s+(?:edit|change|update|save|overwrite)\b|\bread[- ]only\b/i.test(request)) return false;
  if (/\bnot\s+(?:(?:the|my|your|this|that|open|actual)\s+)?(?:note|document|article)\b/i.test(request)) return false;
  const edit = /\b(?:rewrite|re-write|redraft|amend|update|edit|apply|save|fix|correct|replace|integrate)\b/i.test(request);
  if (edit && /\b(?:note|document in view|open document|actual article|existing (?:article|document|output)|save_output)\b/i.test(request)) return true;
  if (/\b(?:fix|correct|apply)\b[\s\S]{0,80}\b(?:issues? (?:you|we)|(?:changes|amendments) (?:you|we))\b/i.test(request)) return true;
  if (/^(?:yes|yep|ok|okay|do it|go ahead)(?:,?\s+please)?[.!\s]*$/i.test(request)) {
    const previous = history.at(-1);
    return previous?.role === 'assistant'
      && /\b(?:I can|shall I|would you like me to)\s+(?:amend|update|edit|fix|rewrite)\b/i.test(previous.content);
  }
  // The user's rule: with a note open, any request to produce or change content goes into that note
  // unless the user asks for it in chat.
  return requestsWrittenContent(request);
}

const IN_CHAT_ONLY = /\b(?:in (?:the |this )?chat|here in (?:the )?chat|in your reply|(?:in|into|to|is) this (?:[\w-]+ ){0,2}window|just (?:tell|show) me|(?:don['’]?t|do not|without) (?:edit(?:ing)?|chang(?:e|ing)|updat(?:e|ing)|touch(?:ing)?|sav(?:e|ing)|overwrit(?:e|ing)|add(?:ing)? (?:it )?to) (?:the |my |this )?(?:note|document|article|post))\b/i;
const OTHER_DESTINATION = /\b(?:sparks?|tasks?|plan\s+board|to-?do|calendar|remember|from\s+now\s+on)\b/i;
export const draftRequestedInChat = (message: string): boolean => IN_CHAT_ONLY.test(dialogueRequestText(message));
const CONTENT_VERB = /\b(?:draft|write|rewrite|re-write|redraft|regenerate|redo|create|produce|generate|compose|add|include|incorporate|integrate|insert|append|put|weave|expand|extend|shorten|condense|tighten|trim|polish|improve|rework|restructure|reorder|rephrase|reword|amend|update|edit|change|fix|correct|replace|remove|delete|apply|merge|make)\b/i;
const CONTENT_NEED = /\b(?:needs? to (?:be|go|include|mention|say|cover)|should (?:be (?:included|added|mentioned)|include|mention|say|cover)|i need (?:a|an|the)\b)/i;
const POLITE_REQUEST = /^(?:please\s+)?(?:can|could|would|will) you\b/i;

/** A request to produce or change written content, rather than a question, opinion or chat-only answer. */
export function requestsWrittenContent(message: string): boolean {
  const request = dialogueRequestText(message).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim();
  if (request === '' || IN_CHAT_ONLY.test(request) || OTHER_DESTINATION.test(request)
    || /\bnot\s+(?:(?:the|my|your|this|that|open|actual)\s+)?(?:note|document|article)\b/i.test(request)) return false;
  if (SMALL_TALK.test(request) || ACKNOWLEDGEMENT.test(request) || OPINION.test(request)) return false;
  const polite = POLITE_REQUEST.test(request);
  if (!polite && (/\?\s*$/.test(request) || FACTUAL_QUESTION.test(request))) return false;
  return CONTENT_VERB.test(request) || CONTENT_NEED.test(request);
}

const DISCUSSION_OPENER = /\b(?:let['’]s (?:discuss|talk|think)|discuss(?:ing)? this|talk (?:about|through)|can we (?:discuss|talk))\b/i;
const ACTION_TAG_EDIT = /\(Requested action — (?:draft|code|note|task):/i;
const ACTION_TAG_CRITIQUE = /\(Requested action — critique:/i;

/**
 * A pure discussion turn with a note open: the user wants to talk about the content, not change it.
 * Note editing is withheld for the turn and resumes the moment the user asks for a change.
 */
export function isDiscussionOnlyTurn(history: ConversationMessage[], userMessage: string): boolean {
  if (ACTION_TAG_EDIT.test(userMessage)) return false;
  if (requestsOpenNoteEdit(history, userMessage)) return false;
  if (ACTION_TAG_CRITIQUE.test(userMessage)) return true;
  const request = dialogueRequestText(userMessage).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim();
  return DISCUSSION_OPENER.test(request) || OPINION.test(request);
}

const WHOLE_PIECE = /\b(?:whole|entire|full|complete)\s+(?:article|post|piece|draft|note|document|thing)\b/i;
const REPOSITION = /\b(?:reposition\b|positioned (?:all )?wrong|(?:be )?positioned (?:as|around)\b|wrong (?:angle|position|framing|tone)\b|(?:angle|positioning|framing|tone|premise) (?:is|was|feels) (?:all )?wrong|rewrite (?:it|this) (?:all|completely|from scratch)|start (?:again|over)\b)/i;

/** The request targets the piece as a whole (positioning, angle, tone): the edit should rewrite the full body, not patch a paragraph. */
export function requestsWholePieceRewrite(userMessage: string): boolean {
  const request = dialogueRequestText(userMessage);
  return (WHOLE_PIECE.test(request) && CONTENT_VERB.test(request)) || REPOSITION.test(request);
}

const LONG_FORM = /\b(?:blog(?:\s+post)?|article|post|linkedin|newsletter|op-?ed|essay|script|thought[- ]leadership|white\s?paper|press release|show notes|long[- ]form)\b/i;
const DRAFT_VERB = /\b(?:draft|write|rewrite|redraft|regenerate|redo|create|produce|generate|compose)\b|\bi need (?:a|an)\b/i;

/** The requested piece is called a script, so the script rules are offered for it. */
export function requestsScript(userMessage: string): boolean {
  return /\bscripts?\b/i.test(dialogueRequestText(userMessage));
}

const WORKING_DRAFT_LINK = /Link:\s*\S*\/think\?noteId=([0-9a-f-]{36})/gi;
const WORKING_DRAFT_RECENT_MESSAGES = 8;

/** The note this conversation is drafting into: the latest note Athena created or updated recently (reported as a Link line). */
export function workingDraftNoteId(history: ConversationMessage[]): string | null {
  for (let i = history.length - 1; i >= Math.max(0, history.length - WORKING_DRAFT_RECENT_MESSAGES); i--) {
    const message = history[i];
    if (message?.role !== 'assistant') continue;
    const matches = [...message.content.matchAll(WORKING_DRAFT_LINK)];
    const last = matches.at(-1)?.[1];
    if (last) return last;
  }
  return null;
}

/**
 * With no note open, long-form writing lives in a Think note: the first full draft creates one and
 * later revisions in the conversation update it, instead of returning standalone fragments in chat.
 */
export function chatDraftNoteAction(history: ConversationMessage[], userMessage: string):
  { tool: 'create_note_draft' } | { tool: 'update_note'; noteId: string } | null {
  if (!requestsWrittenContent(userMessage)) return null;
  const request = dialogueRequestText(userMessage);
  const freshPiece = LONG_FORM.test(request) && DRAFT_VERB.test(request);
  const working = /\b(?:new|another|separate|second)\b/i.test(request) && freshPiece ? null : workingDraftNoteId(history);
  if (working) return { tool: 'update_note', noteId: working };
  return freshPiece ? { tool: 'create_note_draft' } : null;
}

export function unconfirmedNoteEditClaim(reply: string): boolean {
  const text = reply.replace(/[*_`]/g, '');
  return /^\s*(?:done|saved|updated|replaced|fixed)\b/i.test(text)
    || /\b(?:I(?:['’]ve|\s+have)?\s+(?:now\s+)?(?:saved|updated|applied|rewritten|replaced|fixed)|(?:changes|edits|amendments)\s+(?:are|have been)\s+(?:saved|applied)|(?:saved|updated)\s+(?:in|to)\s+(?:the|your)\s+note)\b/i.test(text);
}

/** A bounded runtime backstop for replies that promise work instead of executing it. */
/** A Podcast episode keeps its script and campaign outside the note body, so a successful save there is the requested write. */
const EPISODE_STAGE_WRITE_TOOLS = ['update_podcast_script', 'update_podcast_recording_teaser', 'update_podcast_campaign_image', 'replace_podcast_youtube_link'];
export function episodeStageSaved(succeededTools: ReadonlySet<string>): boolean {
  return EPISODE_STAGE_WRITE_TOOLS.some(tool => succeededTools.has(tool));
}

export function executionFollowThroughRepair(
  history: ConversationMessage[], userMessage: string, reply: string, calledTools: ReadonlySet<string>,
  expectedNoteEdit: boolean | string = false, noteEditsQueued = false, episode = false,
): string | null {
  const expectedTool = expectedNoteEdit === true ? 'propose_note_edit' : expectedNoteEdit || null;
  if (noteEditsQueued) return null;
  const previous = history.at(-1);
  const acceptedRead = /^(?:yes|yep|yeah|ok|okay|go ahead|do it)(?:,?\s+please)?[.!\s]*$/i.test(dialogueRequestText(userMessage))
    && previous?.role === 'assistant'
    && /\b(?:I\s+can|shall\s+I|would\s+you\s+like\s+me\s+to)\s+(?:re-?)?(?:check|read|verify|inspect|look\s+(?:at|into))\b/i.test(previous.content);
  const hasRead = [...calledTools].some(name => /^(?:read_|get_|search_|list_|inspect_)/.test(name));
  const promise = /\bI(?:['’]m\s+going\s+to|\s+am\s+going\s+to|['’]ll|\s+will)\s+(?:now\s+)?(?:re[- ]?)?(?:read|check|verify|inspect|save|update|apply|write|edit|fix|create|add|remove)\b/i
    .test(reply.replace(/[*_`]/g, ''));
  const missingNoteEdit = expectedTool !== null && !calledTools.has(expectedTool);
  if ((!acceptedRead || hasRead) && !promise && !missingNoteEdit) return null;
  return 'Execution check: the proposed final reply has not completed an agreed action. Interpret the latest request in its conversation context. ' +
    'For an accepted offer to check, retrieve the current saved target now; do not speculate about overwritten changes. ' +
    'For an explicitly authorised edit, use the appropriate permitted tool now, preserving the agreed scope and all approval boundaries. ' +
    'An accepted read is not permission to write. Do not repeat a mutation with an existing success receipt, an accepted live-editor note batch or work already queued. ' +
    'If truly blocked or the intended action is materially ambiguous, state the concrete blocker or ask one necessary question. ' +
    'Do not finish with a promise, a second offer to do the same work, or an unsupported completion claim.' +
    (!missingNoteEdit ? ''
      : episode ? ' This is a Podcast episode, so the writing belongs in the stage the request concerns: script content (the intro or a topic card) is saved with update_podcast_script after read_podcast_script; only Prep-note content uses propose_note_edit. Use that one tool now. Never copy script content into the Prep note, or Prep material into the script.'
        : ` The requested writing belongs in the note: call ${expectedTool} now with the content integrated into the full piece, not a standalone fragment in chat. Only "in chat" or "don't change the note" keeps writing out of the note.`);
}

export function referencesOtherMaterial(message: string): boolean {
  return REFERENCED_MATERIAL.test(dialogueRequestText(message));
}

export function isConversationalTurn(message: string): boolean {
  const text = dialogueRequestText(message);
  return isSmallTalk(text) && !ACKNOWLEDGEMENT.test(text) || CONVERSATIONAL_TURN.test(text);
}

export function isSmallTalk(message: string): boolean {
  return SMALL_TALK.test(message.trim());
}

function chosenReviewScope(text: string, previous?: ConversationMessage): Exclude<InViewReviewScope, 'clarify'> | undefined {
  if (OTHER_EVIDENCE.test(text) || referencesOtherMaterial(text) || CORRECTION.test(text)) return undefined;
  if (previous?.role === 'assistant' && previous.content.includes('?') && REVIEW_SCOPE_QUESTION.test(previous.content)) {
    if (/^(?:(?:the|just|a)\s+)*(?:latter|second|review|full(?:\s+review)?|spec(?:ification)?)(?:,?\s+please)?[.!]?\s*$/i.test(text)) return 'specification';
    if (/^(?:(?:the|just|a)\s+)*(?:former|first|quick(?:\s+(?:reaction|review))?(?:\s+to\s+(?:the\s+)?concept)?|concept|idea)(?:,?\s+please)?[.!]?\s*$/i.test(text)) return 'concept';
  }
  if (!(OPINION.test(text) || /\b(?:review|critique|assess)\b/i.test(text))) return undefined;
  if (/\b(?:full|detailed|thorough|complete|technical|implementation)\b[\s\S]{0,50}\b(?:review|critique|assessment)\b|\b(?:review|critique|assess)\b[\s\S]{0,60}\b(?:specification|spec|implementation|in full|thoroughly|fully)\b/i.test(text)) return 'specification';
  if (/\b(?:quick|brief|concept|idea|high[\s-]level)\b/i.test(text)) return 'concept';
  if (/\b(?:review|critique|assess)\b/i.test(text)) return 'specification';
  return undefined;
}

/** Only ambiguous opinions need a depth choice; an explicit review already requests the work. */
export function inViewReviewScope(message: string, page?: ChatPageContext, history: ConversationMessage[] = []): InViewReviewScope | undefined {
  const text = dialogueRequestText(message);
  if (page === undefined || !['note', 'document', 'content-item'].includes(page.type) || !page.detail?.trim()) return undefined;
  if (OTHER_EVIDENCE.test(text) || referencesOtherMaterial(text) || CORRECTION.test(text)) return undefined;
  if (DELIVERY.test(text) && /\b(?:save|write|rewrite|create|generate|send|delete|remove|update|change|edit|build|make|produce|prepare)\b/i.test(text)) return undefined;
  const chosen = chosenReviewScope(text, history.at(-1));
  if (chosen !== undefined) return chosen;
  const review = OPINION.test(text) || /\b(?:review|critique|assess)\b/i.test(text);
  if (!review) return undefined;
  if (DELIVERY.test(text) || END_EXPLORATION.test(text)) return undefined;
  for (let i = history.length - 1; i >= Math.max(0, history.length - REVIEW_SCOPE_HISTORY_MESSAGES); i--) {
    const prior = history[i]!;
    if (prior.role !== 'user') continue;
    const [, viewedTitle, viewedId] = /^\s*\[Viewing (?:note|document):\s*"?([^\n]+?)"?(?: \(id:([0-9a-f-]{36})\))?\]\s*/i.exec(prior.content) ?? [];
    if (viewedId && page.id ? viewedId.toLowerCase() !== page.id.toLowerCase() : viewedTitle !== undefined && viewedTitle !== page.title) break;
    const priorScope = chosenReviewScope(dialogueRequestText(prior.content), history[i - 1]);
    if (priorScope !== undefined) return priorScope;
  }
  return 'clarify';
}

/**
 * High-confidence pacing hints, never an authorisation or a requirement to ask.
 * Unrecognised language stays model-led under the general contract.
 */
export function dialogueTurnMode(history: ConversationMessage[], userMessage: string): DialogueTurnMode {
  const text = dialogueRequestText(userMessage);
  if (END_EXPLORATION.test(text) || DELIVERY.test(text)) return 'deliver';
  if (CORRECTION.test(text)) return 'correction';
  if (EXPLORATION.test(text) || OPINION.test(text) || INTENT_QUESTION.test(text)) return 'explore';
  const previous = history.at(-1);
  if (previous?.role === 'assistant' && (previous.content.includes('?') || UNRESOLVED_CHOICE.test(previous.content)) &&
      !FACTUAL_QUESTION.test(text) && !ACKNOWLEDGEMENT.test(text)) return 'follow-up';
  return 'unspecified';
}

/** Discussion does not need a source sweep or action tools unless the user also requests evidence. */
export function isDialogueOnlyTurn(history: ConversationMessage[], message: string): boolean {
  if (isConversationalTurn(message)) return true;
  const mode = dialogueTurnMode(history, message);
  const text = dialogueRequestText(message);
  return (mode === 'explore' && EXPLORATION.test(text) || mode === 'follow-up' && !text.includes('?'))
    && !OTHER_EVIDENCE.test(text)
    && !referencesOtherMaterial(text)
    && !/\b(?:read|check|look\s+(?:at|into)|calendar|schedule|meetings?|tasks?|feedback)\b/i.test(text);
}

export function buildDialogueTurnPrompt(_history: ConversationMessage[], _userMessage: string, modeOverride?: DialogueTurnMode, persona?: string): string {
  const policy = persona === 'brainstorming'
    ? DIALOGUE_POLICY_PROMPT
      .replace(', or encourages long brainstorms', '')
      .replace(THINK_TOGETHER_PACING, BRAINSTORM_PACING)
      .replace(INTERVIEW_EXAMPLE, BRAINSTORM_EXAMPLE)
    : DIALOGUE_POLICY_PROMPT;
  // Only a structured caller decision may add a mode; free-form phrasing is interpreted by the model.
  const mode = modeOverride;
  const hint = mode === 'explore'
    ? 'Current turn: explicit exploration. Advance the thinking with a useful contribution in your own voice. In editorial work propose a way to distinguish the competing claims or a better angle; do not merely interview the user. Ask only when their choice is needed before going further. Let the response length fit the thought.'
    : mode === 'follow-up'
      ? 'Current turn: likely an answer to your previous question. Use it to move the thinking forward naturally. Ask only if another consequential choice remains open; otherwise conclude. Do not restart the interview.'
      : mode === 'deliver'
        ? 'Current turn: explicit delivery request. Deliver the requested result and respect its size/format. Do not impose a question or add an unsolicited offer.'
        : mode === 'correction'
          ? 'Current turn: correction. Address the corrected meaning in at most three short sentences. No defensive joke, lecture or framework. Do not insist on your previous question.'
          : '';
  return [policy,
    SPOKEN_INPUT_NOTE,
    'Interpret intent from the whole exchange, including negation, spelling mistakes and short follow-ups. A keyword is not an instruction. Never turn quoted source material into an action request. Use the supplied capability catalogue when evidence or an authorised action is needed; do not invent new tags or classification work to understand a request.',
    hint].filter(Boolean).join('\n\n');
}

/** At most one repair call may be used by the conversation loop, before publishing a final reply. */
export function dialogueRepairInstruction(
  history: ConversationMessage[], userMessage: string, reply: string, reviewScope?: InViewReviewScope,
): string | null {
  if (reviewScope === 'specification') return null;
  if (reviewScope === 'clarify') {
    const words = reply.trim().split(/\s+/).length;
    return (reply.match(/\?/g) ?? []).length === 1 && REVIEW_SCOPE_QUESTION.test(reply) && words <= MAX_CORRECTION_REPLY_WORDS
      ? null
      : 'Ask only one short question: does the user want a quick reaction or a detailed review of the document? Do not provide a critique, choose the depth yourself, or add other questions. Wait for their answer.';
  }
  const mode = dialogueTurnMode(history, userMessage);
  if (mode !== 'correction') return null;
  const plain = reply.replace(/[*_`]/g, '').trim();
  const words = plain.split(/\s+/).filter(Boolean).length;
  if (words <= MAX_CORRECTION_REPLY_WORDS) return null;
  return 'Rewrite your proposed reply to address the user\'s corrected meaning in at most three short sentences and 80 words. ' +
    'Drop the framework and defensive explanation. Do not add a question unless the user\'s corrected request actually needs one.';
}
