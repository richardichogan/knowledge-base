import type { ChatPageContext, ConversationMessage } from '../types/aiContext.js';
import { AiError } from '../types/errors.js';
import { selectChatGuidance } from './guidanceConditions.js';
import type { DialoguePromptId } from './promptGuidance/dialogue.js';

export type DialogueTurnMode = 'explore' | 'follow-up' | 'deliver' | 'correction' | 'unspecified';

const EXPLORATION = /\b(?:help me (?:think|design|explore|work out)|(?:I am|I['’]m) (?:trying to work out|not (?:entirely |quite )?sure)|(?:I (?:am|was|have been)|I['’]m|I['’]ve been) (?:thinking|wondering)|I think|(?:I want|I['’]d like) to explore|what if|let['’]s (?:think|explore|discuss|brainstorm)|think (?:this|it) through)\b/i;
const INTENT_QUESTION = /^(?:should (?:we|i)|do (?:we|i) need to|would it (?:help|be (?:better|useful|worth))|is it worth)\b/i;
const DELIVERY = /(?:^|[.!?;:,]\s+|\b(?:and|then|now)\s+)(?:(?:please|can you|could you|would you)\s+)?(?:draft|write|rewrite|generate|create|save|send|delete|remove|update|change|replace|edit|produce|prepare|make|build|summari[sz]e|translate|explain|compare|return|give me)\b/i;
const END_EXPLORATION = /\b(?:no (?:more )?questions|no discussion|just (?:draft|write|generate|do it)|go ahead)\b/i;
const CORRECTION = /^(?:no[,.!]?\s|you (?:are|'re|’re) (?:still )?(?:missing|wrong)|that(?:'s| is|’s) not what)|\b(?:stop writing|not asking you|you misunderstood)\b/i;
const FACTUAL_QUESTION = /^(?:(?:in|using) [^,]{1,45},\s*)?(?:what|when|where|who|why|how|which|is|are|does|do|can you explain|explain|compare)\b/i;
const ACKNOWLEDGEMENT = /^(?:yes|yep|no|okay|ok|thanks|thank you|cheers|great|fine|looks good)[.!\s]*$/i;
const MAX_CORRECTION_REPLY_WORDS = 80;
const CLARIFICATION_HISTORY_OFFSET = 2;
const SCRIPT_HISTORY_SCAN_LIMIT = 4;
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
  return message.replace(/^\s*\[Viewing (?:note|canvas|document|image):[^\n]*\]\s*/i, '').trim();
}

const ACCEPTANCE = /^(?:(?:yes|yep|yeah|ok|okay|sure|right|fine|great|please|just|then|now)[,!.]?\s+)*(?:yes|yep|yeah|ok|okay|sure|do it|do that|go ahead(?: and do (?:it|that))?|go for it|proceed|please do)(?:[,!.]?\s+(?:please|now|then|thanks|thank you))*[.!\s]*$/i;
const OFFER_LEAD = /\b(?:I can|I could|I['’]ll|I will|I should|shall I|should I|would you like me to|do you want me to|want me to|if you (?:want|like|prefer|would like|['’]d like))\b/i;
const NOTE_OFFER = /\b(?:I can|I could|I['’]ll|I will|shall I|should I|would you like me to|do you want me to|want me to)\s+(?:(?:go ahead and|now|then|just)\s+)?(?:amend|update|edit|fix|rewrite|re-write|replace|overwrite|apply|make (?:the|those|these) changes)\b/i;
const CHAT_DESTINATION = /\b(?:in (?:the |this )?chat|here in (?:the )?chat|in (?:this|my|the next) (?:reply|message)|(?:text|draft|version|article|rewrite|copy) (?:right )?here|paste (?:it|the \w+) here|(?:show|give|send|post|paste) (?:it|you|them|the \w+(?: \w+)?) (?:here|below))\b/i;

/** A bare acceptance ("ok, do it") of whatever the assistant last offered. */
export function acceptsOffer(message: string): boolean {
  return ACCEPTANCE.test(dialogueRequestText(message).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim());
}

/** Where the assistant's most recent offer would put the work: the open note, or a reply in chat. */
export function offeredDestination(content: string): 'note' | 'chat' | undefined {
  const sentences = content.replace(/[*_`]+/g, '').split(/(?<=[.!?…])\s+|\n+/).map(sentence => sentence.trim()).filter(Boolean);
  for (let i = sentences.length - 1; i >= 0; i--) {
    const sentence = sentences[i]!;
    if (CHAT_DESTINATION.test(sentence) && OFFER_LEAD.test(sentence)) return 'chat';
    if (NOTE_OFFER.test(sentence)) return 'note';
  }
  return undefined;
}

/** The assistant's last offer, when it was to change the open note. */
export function acceptedNoteOffer(history: ConversationMessage[], message: string): string | undefined {
  const previous = history.at(-1);
  if (previous?.role !== 'assistant' || !acceptsOffer(message) || offeredDestination(previous.content) !== 'note') return undefined;
  const sentences = previous.content.replace(/[*_`]+/g, '').split(/(?<=[.!?…])\s+|\n+/).map(sentence => sentence.trim());
  return sentences.reverse().find(sentence => NOTE_OFFER.test(sentence));
}

/** Accepting an offer to show the text in chat never authorises a note change. */
export function acceptsChatOffer(history: ConversationMessage[], message: string): boolean {
  const previous = history.at(-1);
  return previous?.role === 'assistant' && acceptsOffer(message) && offeredDestination(previous.content) === 'chat';
}

const REFUSES_EDIT = /\b(?:don['’]?t|do not|never|without)\s+(?:edit|change|update|save|overwrite|touch)\b/i;
const REFUSES_WHOLE_EDIT = /\b(?:don['’]?t|do not|never|without)\s+(?:edit|change|update|touch)(?:\s+(?:it|this|that|anything|any of (?:it|this)|(?:the|my|this) (?:note|document)))?(?=\s*(?:[.!?,;:—–]|$)|\s+(?:yet|now|just|but|and|until)\b)/i;
const EDIT_CLAUSE = /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:just\s+)?(?:fix|correct|apply|amend|replace|insert|add|append|integrate|edit|update|fill in|rewrite)\b/i;

/** "Don't edit the note" refuses the change; "add a section and do not change the script cards" only limits it. */
export function refusesEdit(text: string): boolean {
  if (!REFUSES_EDIT.test(text)) return false;
  return REFUSES_WHOLE_EDIT.test(text)
    || !text.split(/[.!?;,:]\s+|\s+[—–-]\s+|\s+(?:but|then|and then)\s+/i).some(clause => EDIT_CLAUSE.test(clause.trim()));
}

export function requestsOpenNoteEdit(history: ConversationMessage[], userMessage: string): boolean {
  const request = dialogueRequestText(userMessage);
  if (draftRequestedInChat(request) || refusesEdit(request) || /\bread[- ]only\b/i.test(request)) return false;
  if (/\bnot\s+(?:(?:the|my|your|this|that|open|actual)\s+)?(?:note|document|article)\b/i.test(request)) return false;
  const edit = NOTE_EDIT_REQUEST.test(writingIntentText(request));
  if (edit && /\b(?:note|document in view|open document|actual article|existing (?:article|document|output)|save_output)\b/i.test(request)) return true;
  if (/\b(?:fix|correct|apply)\b[\s\S]{0,80}\b(?:issues? (?:you|we)|(?:changes|amendments) (?:you|we))\b/i.test(request)) return true;
  if (acceptsOffer(request)) return acceptedNoteOffer(history, request) !== undefined;
  // The user's rule: with a note open, any request to produce or change content goes into that note
  // unless the user asks for it in chat. "Give me a LinkedIn post" asks for a new piece, not a note change.
  if (GIVE_PIECE.test(writingIntentText(request))) return false;
  return requestsWrittenContent(request);
}

const IN_CHAT_ONLY = /\b(?:in (?:the |this )?chat|here in (?:the )?chat|in your reply|(?:in|into|to|is) this (?:[\w-]+ ){0,2}window|just (?:tell|show) me|(?:don['’]?t|do not|without) (?:edit(?:ing)?|chang(?:e|ing)|updat(?:e|ing)|touch(?:ing)?|sav(?:e|ing)|overwrit(?:e|ing)|add(?:ing)? (?:it )?to) (?:the |my |this )?(?:note|document|article|post))\b/i;
// "Replace the note with the draft in the chat" says where the replacement text is, not where the answer goes.
const CHAT_SOURCE = new RegExp(String.raw`\b(?:replace|overwrite|update|fill|swap|refresh|populate|substitute)\b(?!\s+(?:me|us)\b)[^.!?\n]{0,80}?\b(?:with|using)\s+`
  + String.raw`(?:(?:the|this|that|your|my)\s+)?(?:(?:new|revised|updated|final|rewritten|latest|full|complete)\s+)?(?:draft|version|rewrite|text|copy|article|newsletter|post|one)\b`
  + String.raw`(?:\s+(?:you|i)\s+(?:just\s+)?(?:wrote|gave|produced|showed|pasted|shared|drafted|sent|posted|put))?\s+(?:(?:above|earlier)\s+)?(?:in|from)\s+(?:the\s+|this\s+)?chat(?:\s+window)?\b`, 'gi');
const OTHER_DESTINATION = /\b(?:sparks?|tasks?|plan\s+board|to-?do|calendar|remember|from\s+now\s+on)\b/i;
export function draftRequestedInChat(message: string): boolean {
  const request = dialogueRequestText(message);
  const destination = /\b(?:don['’]?t|do not|never|without)\b/i.test(request) ? request : request.replace(CHAT_SOURCE, ' ');
  return IN_CHAT_ONLY.test(destination)
    || /\bnot (?:a request|asking you) to (?:change|update|edit|overwrite) (?:the|this|my) note\b/i.test(request);
}

const CHAT_DRAFT_LOOKBACK = 4;
const NOTE_ACTION = /\b(?:save|apply|replace|overwrite|update|amend|edit|fix|correct|change|insert|add|remove|delete|integrate|merge|re-?write|redraft|rework)\b|\b(?:in|into|to|onto)\s+(?:the|this|my|that|your)\s+(?:open\s+)?(?:note|document|script|article|newsletter)\b/i;
const DELIVERY_FOLLOW_UP = /\b(?:give|show|send|let)\s+(?:me|us)\b|\b(?:write|draft|produce|compose|generate|create)\b|\bwhere(?:['’]s| is)\s+(?:it|the|my)\b|^(?:(?:ok|okay|yes|right|then|now|please|just)[,!.]?\s+)*(?:go on|continue|carry on|try (?:it )?again|get on with it|do it|do what i (?:asked|told) you(?: to do)?)(?:[,!.]?\s+(?:then|please|now))*[.!\s]*$/i;
const viewingMarker = (text: string): string | undefined => /^\s*\[Viewing (?:note|canvas|document|image):[^\n]*\]/i.exec(text)?.[0].trim();

/** A follow-up such as "give me the actual message now" still wants the piece the user recently asked to see in chat. */
export function continuesChatDraft(history: readonly ConversationMessage[], message: string): boolean {
  if (draftRequestedInChat(message)) return true;
  const request = dialogueRequestText(message);
  if (NEW_SUBJECT.test(request) || NOTE_ACTION.test(writingIntentText(request)) || !DELIVERY_FOLLOW_UP.test(request)) return false;
  if (acceptedNoteOffer([...history], message) !== undefined) return false;
  const marker = viewingMarker(message);
  for (const turn of history.filter(item => item.role === 'user').slice(-CHAT_DRAFT_LOOKBACK).reverse()) {
    const earlier = viewingMarker(turn.content);
    if (marker && earlier && marker !== earlier) return false;
    if (draftRequestedInChat(turn.content)) return true;
    if (NOTE_ACTION.test(writingIntentText(dialogueRequestText(turn.content)))) return false;
  }
  return false;
}
const CONTENT_VERB = /\b(?:draft|write|rewrite|re-write|redraft|re-draft|regenerate|redo|re-do|create|produce|generate|compose|add|include|incorporate|integrate|insert|append|put|weave|expand|extend|shorten|condense|tighten|trim|polish|improve|rework|re-work|restructure|reorder|rephrase|re-phrase|reword|re-word|amend|update|edit|change|fix|correct|replace|remove|delete|apply|merge|make)\b/i;
// An action in the subject matter ("a tool I built to replace ...") is not an instruction.
// Leads may be followed by up to two intensifiers ("just bloody rewrite it", "completely re-write").
const REQUEST_LEAD = String.raw`(?:^|[.!?;:,\n]\s*|\b(?:and|then|now|just|please|so|but|also|let['’]s|help me|feel free to|(?:can|could|would|will) (?:you|we)|(?:i (?:want|need|would like)|i['’]d like) you to|now you can|you (?:now |still |also )?(?:need to|should|must))\s+)(?:(?:bloody|fucking|really|actually|properly|now|just|please|then|also|[a-z]+(?:ly|yl))\s+){0,2}`;
const CONTENT_REQUEST = new RegExp(REQUEST_LEAD + CONTENT_VERB.source, 'i');
// "do the bloody rewrite", "I said to make this a script" and "you did not replace the text" ask for the edit as firmly as an imperative.
const EDIT_DEMAND = new RegExp(String.raw`\bdo (?:the|a|that|this|my|your)\s+(?:\w+\s+)?(?:re-?write|re-?draft|edit|fix|update|changes?|corrections?)\b`
  + String.raw`|\bi (?:said|asked you|told you) to\s+` + CONTENT_VERB.source
  + String.raw`|\byou (?:still )?(?:did ?n['’]?t|did not|have ?n['’]?t|have not|never|forgot to)\s+(?:actually |even |properly )?` + CONTENT_VERB.source, 'i');
const COMPLAINT_LEAD = new RegExp(String.raw`\byou (?:still )?(?:did ?n['’]?t|did not|have ?n['’]?t|have not|never|forgot to)\s+(?:actually |even |properly )?(?=` + CONTENT_VERB.source + ')', 'gi');

/** "YOU DID NOT REPLACE THE TEXT" demands the edit; it does not forbid it. */
export function isEditComplaint(message: string): boolean {
  return EDIT_DEMAND.test(writingIntentText(dialogueRequestText(message)));
}

/** Reads a complaint about a missed edit as the instruction it repeats. */
export function complaintAsInstruction(text: string): string {
  return text.replace(COMPLAINT_LEAD, '');
}
const DESCRIBED_ACTION = new RegExp(String.raw`\b(?:to|can|could|will|would|might|lets? (?:me|us|them)|i|we|they)\s+` + CONTENT_VERB.source, 'i');
const DESCRIBED_CLAUSE = new RegExp(DESCRIBED_ACTION.source + String.raw`[^.!?;:\n]*`, 'gi');
const VERB_LIST_SEPARATOR = new RegExp(String.raw`(?:,\s*|\b(?:and|then)\s+){1,3}(?=${CONTENT_VERB.source})`, 'gi');
const NOTE_EDIT_REQUEST = new RegExp(REQUEST_LEAD + String.raw`(?:re-?write|redraft|amend|update|edit|apply|save|fix|correct|replace|integrate)\b`, 'i');
const CONTENT_NEED = /\b(?:needs? to (?:be (?:added|included|mentioned|changed|removed|updated|rewritten|replaced|corrected|shortened|expanded|moved)|go|include|mention|say|cover)|should (?:be (?:included|added|mentioned)|include|mention|say|cover)|you (?:also |still )?(?:need|have) to (?:bring in|add|include|mention|cover|explain|address|reference|link))\b/i;
const POLITE_REQUEST = /^(?:please\s+)?(?:can|could|would|will) (?:you|we)\b/i;

const NEW_SUBJECT = /\b(?:new (?:topic|subject)|(?:switch|change) (?:the )?(?:topic|subject)|unrelated(?: question)?|start (?:over|afresh)|ignore (?:the )?(?:previous|earlier|above))\b/i;
const REFER_BACK = /\b(?:what (?:we|you|i)(?:['’]ve| have)? (?:got|discussed|agreed|covered|said|gathered|found|written)|(?:this|our|the above) (?:discussion|conversation|exchange|chat)|(?:based on|using|from) (?:this|that|these|those|the above)(?=\s*[.!?,;:]|$)|as discussed)\b/i;
const CONTINUE_DRAFT = /^(?:now |then |go ahead and )?(?:please )?(?:write|draft|compose|produce|generate) (?:it|(?:the|that|our) (?:newsletter|article|blog(?: post)?|(?:linkedin |bluesky )?post|script|show notes))(?: in chat)?[.!\s]*$/i;
const PROGRESS_CHECK = /\b(?:(?:done|finished|ready|completed?|heard back)(?:\s+\w+){0,3} yet|any (?:progress|updates?|news) (?:on (?:this|that|it)|yet)|how (?:is|are) (?:\w+ ){0,3}(?:going|getting on))\b/i;

export function referencesConversation(message: string): boolean {
  return !NEW_SUBJECT.test(message) && (REFER_BACK.test(message) || CONTINUE_DRAFT.test(message));
}

export function asksForClarification(message: string): boolean {
  return /^(?:what|why|what (?:happened|went wrong|do you mean|does that mean)|why (?:not|is that|did (?:it|that|the draft) fail)|(?:(?:can|could) you )?(?:please )?(?:explain|clarify)(?: that)?)[?!.\s]*$/i.test(dialogueRequestText(message));
}

export function asksAboutFailedNoteEdit(message: string): boolean {
  const text = dialogueRequestText(message);
  return /^(?:(?:is|was) (?:it|the (?:rewrite|edit)) (?:still )?(?:running|in progress)|did (?:it|the (?:rewrite|edit)) get (?:saved|applied)|has (?:it|the (?:rewrite|edit)) (?:finished|completed|been saved)(?: yet)?)[?!.\s]*$/i.test(text);
}

export function continuesConversation(message: string): boolean {
  const text = dialogueRequestText(message);
  if (NEW_SUBJECT.test(text)) return false;
  return referencesConversation(text) || PROGRESS_CHECK.test(text) || asksForClarification(text)
    || /\b(?:while|whilst) (?:we|you|i)(?:['’]re| are|['’]m| am)? wait(?:ing)?\b/i.test(text)
    || acceptsOffer(text)
    || /^(?:yes|yep|ok|okay|go ahead|do (?:it|that)|(?:please )?(?:continue|try (?:it |this |that )?again))(?:,? please)?[?!. ]*$/i.test(text);
}

// Match a request for a piece, not "I put the app together" or "how do I put a newsletter together?".
const PIECE = String.raw`(?:[\w'’-]+\s+){0,6}(?:newsletter|blog|post|repost|article|draft|script|show notes|piece|digest|roundup|copy|email|message|reply|bio|abstract|introduction|paragraph|section|outline|document)\b`;
const NEED_PIECE = new RegExp(String.raw`(?:^|[.!?;:,\n]\s*)i need (?:a|an|the)\s+${PIECE}(?=$|[.!?,;:]|\s+(?:on|about|for|from|based|using|in|to|as)\b)`, 'i');
// "Then give me the draft", "can you gove me a LI repost" (as typed).
const GIVE_PIECE = new RegExp(String.raw`(?:^|[.!?;:,\n]\s*|\b(?:then|now|and|just|please|(?:can|could|would|will) you)\s+)(?:g\w{1,3}|send) me (?:a|an|the|that|this|your|my)\s+${PIECE}`, 'i');
const COMPOSITION = new RegExp(String.raw`(?:^|[.!?;:,\n]\s*|\b(?:now|then|and)\s+)(?:(?:please|(?:can|could|will|would) you|do you want to|let['’]s|i (?:need|want) you to)\s+)*(?:put|pull)\s+(?:together\s+${PIECE}|${PIECE}\s+together\b)`, 'i');
const INDIRECT_DRAFT = new RegExp(String.raw`(?:^|[.!?;:,\n]\s*)do you want to (?:write|draft|compose|produce|rewrite|create)\s+${PIECE}`, 'i');

export function requestsComposition(message: string): boolean {
  const text = writingIntentText(dialogueRequestText(message));
  return COMPOSITION.test(text) || INDIRECT_DRAFT.test(text) || NEED_PIECE.test(text) || GIVE_PIECE.test(text);
}

// A one-letter slip in an edit verb ("repalce", "updte") still carries the instruction.
const TYPO_VERBS = ['replace', 'rewrite', 'overwrite', 'redraft', 'update', 'delete'];
const NOT_TYPOS = new Set(['rewrote', 'overwrote', 'relace', 'replay', 'replica']);
function correctedVerb(word: string): string | undefined {
  const typed = word.toLowerCase();
  if (TYPO_VERBS.includes(typed) || NOT_TYPOS.has(typed)) return undefined;
  for (const verb of TYPO_VERBS) {
    if (typed.length === verb.length) {
      const diffs: number[] = [];
      for (let i = 0; i < verb.length && diffs.length < 3; i++) if (typed[i] !== verb[i]) diffs.push(i);
      const [first = -1, second = -1] = diffs;
      if (diffs.length === 1 || diffs.length === 2 && second === first + 1 && typed[first] === verb[second] && typed[second] === verb[first]) return verb;
    } else if (typed.length === verb.length - 1) {
      for (let i = 0; i < verb.length; i++) if (verb.slice(0, i) + verb.slice(i + 1) === typed) return verb;
    }
  }
  return undefined;
}

/** In "it can edit and replace clips", both verbs describe the subject. Keep separate requests intact. */
export function writingIntentText(request: string): string {
  return request.replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/g, '…')
    .replace(/\b[a-z]{5,9}\b/gi, word => correctedVerb(word) ?? word)
    .replace(/\b(i|we|they|it|you) (?:just|now|then) /gi, '$1 ')
    .replace(DESCRIBED_CLAUSE, clause => clause.replace(VERB_LIST_SEPARATOR, ' '));
}

// "Why am I having to ask again, create a script …": a complaint clause does not turn the instruction after it into a question.
const IMPERATIVE_CLAUSE = /,\s+(?=(?:(?:just|please|now|then|so|and)\s+){0,2}(?:draft|write|re-?write|redraft|create|produce|generate|compose)\s+(?:(?:me|us)\s+)?(?:a|an|the|this|that|it|my|our|your)\b)/i;
const HOW_TO = /^(?:how (?:do|can|should|would|could) (?:i|we|you)|what(?:['’]s| is) the best way)\b/i;

function writingClauses(sentence: string): string[] {
  return /\?\s*$/.test(sentence) || HOW_TO.test(sentence) ? [sentence] : sentence.split(IMPERATIVE_CLAUSE);
}

/** A request for written content. Note routing excludes explicit chat-only answers; reply review includes them. */
export function requestsWrittenContent(message: string, destination: 'note' | 'reply' = 'note'): boolean {
  const request = dialogueRequestText(message).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim();
  if (request === '' || OTHER_DESTINATION.test(request)) return false;
  if (destination === 'note' && (draftRequestedInChat(request)
    || /\bnot\s+(?:(?:the|my|your|this|that|open|actual)\s+)?(?:note|document|article)\b/i.test(request))) return false;
  if (SMALL_TALK.test(request) || ACKNOWLEDGEMENT.test(request)) return false;
  return writingIntentText(request).split(/(?<=[.!?])\s+/).some(sentence => {
    if (OPINION.test(sentence)) return false;
    return writingClauses(sentence).some(clause => {
      if (EDIT_DEMAND.test(clause)) return true;
      if (/^do you want to\b/i.test(clause) && requestsComposition(clause)) return true;
      if (!POLITE_REQUEST.test(clause) && FACTUAL_QUESTION.test(clause)) return false;
      if (requestsComposition(clause)) return true;
      if (!POLITE_REQUEST.test(clause) && /\?\s*$/.test(clause)) return false;
      return CONTENT_REQUEST.test(clause) || CONTENT_NEED.test(clause);
    });
  });
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const EXACT_WORDS = new RegExp(`\\bexactly\\s+(\\d{1,3}|${NUMBER_WORDS.slice(1).join('|')})\\s+words?\\b`, 'i');
const MAX_EXACT_REPLY_WORDS = 100;
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;

/** The exact length the user set for a short piece, as in "a greeting in exactly five words". */
export function exactWordRequest(message: string): number | undefined {
  const match = EXACT_WORDS.exec(dialogueRequestText(message));
  if (!match) return undefined;
  const raw = (match[1] ?? '').toLowerCase();
  const words = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS.indexOf(raw);
  return words > 0 && words <= MAX_EXACT_REPLY_WORDS ? words : undefined;
}

export function wordCount(text: string): number {
  return text.match(WORD)?.length ?? 0;
}

/** The whole reply, or one line of it when the piece sits beside other requested text, has the exact length. */
export function meetsExactWordCount(reply: string, words: number): boolean {
  return wordCount(reply) === words || reply.split('\n').some(line => wordCount(line) === words);
}

const VIEW_ASK = new RegExp(String.raw`^(?:(?:so|and|ok(?:ay)?|right|well|now|then|athena)[,\s]+)*`
  + String.raw`(?:(?:(?:what(?:['’]?s| is| are)|give me|tell me|let me have)\s+)?(?:your|any)\s+(?:(?:honest|current|overall|updated|latest|own|new|final)\s+)*(?:views?|opinions?|take|thoughts?|verdict|assessment|reaction)|thoughts|what do you (?:think|reckon))`
  + String.raw`(?:\s+(?:now|then|again|please|so far|this time|athena|(?:on|of|about) (?:it|this|that|(?:the|this|my) \w+(?: \w+)?)))*[?!.\s]*$`, 'i');

/** "your view now?": every sentence only asks what Athena thinks, so nothing is to be changed whatever came before it. */
export function isViewOnlyTurn(message: string): boolean {
  if (ACTION_TAG_EDIT.test(message)) return false;
  const request = dialogueRequestText(message).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim();
  const sentences = request.split(/(?<=[.!?])\s+|\n+/).map(sentence => sentence.trim()).filter(Boolean);
  const intent = writingIntentText(request);
  return sentences.length > 0 && sentences.every(sentence => VIEW_ASK.test(sentence))
    && !CONTENT_REQUEST.test(intent) && !CONTENT_NEED.test(intent) && !EDIT_DEMAND.test(intent);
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
  const intent = writingIntentText(request);
  return DISCUSSION_OPENER.test(request) || OPINION.test(request) || isViewOnlyTurn(userMessage)
    || (DESCRIBED_ACTION.test(intent) && !CONTENT_REQUEST.test(intent) && !CONTENT_NEED.test(intent));
}

const PIECE_REWRITE = /(?:^|[.!?;,\n]\s*)(?:(?:then|now|just|please|(?:can|could|would|will) you|i (?:want|need) you to)\s+)*(?:re-?write|redraft|rework|redo)\s+(?:(?:(?:the|this|my|our)\s+)?(?:(?:whole|entire|full|complete|current|open)\s+)?(newsletter(?: post)?|blog(?: post)?|article|post|piece|draft)|this|it)\b(?=$|[.!?,;]|\s+(?:with|using|based on|in light of|from scratch|completely|as a whole|all|to reflect)\b)/i;
const PART_OF_PIECE = /\b(?:section|paragraph|sentence|line|phrase|wording|word|intro(?:duction)?|outro|opening|ending|closing|conclusion|title|headline|excerpt|summary|heading|chapter|selection|selected|passage|snippet|part|bullet|caption|quote|link)s?\b/i;

/** Pronouns only resolve to a saved editorial note, never a Script, selection or inferred topic. */
export function requestsWholePieceRewrite(message: string, type?: string): boolean {
  if (type !== 'newsletter' && type !== 'blog') return false;
  const request = writingIntentText(dialogueRequestText(message).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim());
  if (draftRequestedInChat(request) || PART_OF_PIECE.test(request)
    || /\b(?:read[- ]only|instead|example|hypothetically|suppose|imagine|if|whether (?:to|(?:you|i|we) should)|separate|another|new (?:note|draft)|not (?:the|this)|(?:don['’]?t|do not|never) (?:save|edit|change|touch|apply|overwrite|rewrite)|without (?:saving|applying|editing)|(?:show|tell) me how)\b/i.test(request)) return false;
  const match = PIECE_REWRITE.exec(request);
  if (!match) return false;
  const target = match[1]?.toLowerCase();
  return !target || !target.startsWith('newsletter') && !target.startsWith('blog') || target.startsWith(type);
}

const RETRY_NUDGE = /^(?:don['’]t worry,?\s+)?(?:(?:ok|okay|yes|yep|right)[,!.]?\s+)?(?:then |please |just |now )*(?:get on with it|do what i (?:asked|told) you to do|try (?:it )?again|update (?:the|this) note|do it|replace (?:it|the note)|update it|apply it|save it)[.! ]*$/i;

/** "Just do it", "try again": a bare push to finish the last request. */
export function isRetryNudge(message: string): boolean {
  return RETRY_NUDGE.test(dialogueRequestText(message));
}

/** Retry only an identified, definitively unqueued editorial request, never a possibly saved write. */
export function retryNoteRequest(history: ConversationMessage[], message: string, noteId: string): string | undefined {
  if (!isRetryNudge(message)) return;
  const sameNote = (text: string): boolean => text.startsWith('[Viewing note: "')
    && text.split('\n', 1)[0]?.endsWith(`(id:${noteId})]`) === true;
  if (message.startsWith('[Viewing ') && !sameNote(message)) return;
  const clarification = history.at(-CLARIFICATION_HISTORY_OFFSET);
  const offset = clarification?.role === 'user' && asksForClarification(clarification.content)
    && sameNote(clarification.content) && history.at(-1)?.role === 'assistant' && !history.at(-1)?.incompleteDraft
    ? CLARIFICATION_HISTORY_OFFSET : 0;
  const failed = history.at(-1 - offset);
  const original = history.at(-CLARIFICATION_HISTORY_OFFSET - offset);
  if (failed?.role !== 'assistant' || !['quote', 'review', 'not-queued'].includes(failed.incompleteDraft ?? '')
    || original?.role !== 'user' || !sameNote(original.content) || draftRequestedInChat(original.content)) return;
  const request = dialogueRequestText(original.content);
  if (!requestsOpenNoteEdit([], request) || /\b(?:new|separate|another|publish|schedule|send|email|outputs?)\b/i.test(request)) return;
  return request;
}

const LONG_FORM = /\b(?:blog(?:\s+posts?)?|articles?|posts?|linkedin|newsletters?|op-?ed|essay|scripts?|thought[- ]leadership|white\s?paper|press release|show notes|long[- ]form)\b/i;
const DRAFT_VERB = /\b(?:draft|write|rewrite|redraft|regenerate|redo|create|produce|generate|compose|merge|combine|consolidate)\b|\bi need (?:a|an)\b/i;
// "Merge the best parts of both into a new script" commissions a Script from existing material.
const SCRIPT_FROM_SOURCES = /\b(?:merge|combine|consolidate|blend)\b[^.!?\n]{0,80}?\binto\s+(?:(?:a|an|one|single|the|new|fresh|training|presentation|video|spoken|short)\s+){0,4}script\b/i;
const TWO_DRAFTS_COUNT = 2;
const THREE_DRAFTS_COUNT = 3;
const FOUR_DRAFTS_COUNT = 4;
const FIVE_DRAFTS_COUNT = 5;
const PAIR_DRAFT_COUNT = TWO_DRAFTS_COUNT;
const SINGLE_DRAFT_COUNT = 1;
const PIECE_MATCH_INDEX = 2;
const ADDITIONAL_DRAFT_COUNTS = new Map<string, number>([
  ['two', TWO_DRAFTS_COUNT], ['three', THREE_DRAFTS_COUNT], ['four', FOUR_DRAFTS_COUNT], ['five', FIVE_DRAFTS_COUNT],
]);

/** The requested piece is called a script, so the script rules are offered for it. */
export function requestsScript(userMessage: string): boolean {
  return /\bscripts?\b/i.test(dialogueRequestText(userMessage));
}

export function commissionsSpokenScript(message: string, history: readonly ConversationMessage[]): boolean {
  const request = writingIntentText(dialogueRequestText(message));
  const commission = (text: string): boolean =>
    !/\b(?:podcast|show notes|(?:python|javascript|powershell|bash|shell|sql) script|script (?:in (?:python|javascript|powershell|bash|sql)|to (?:run|deploy|install|automate|delete|rename|copy|parse|download)))\b/i.test(text)
    && (/\b(?:write|draft|create|produce|generate|re-?write|redraft)\s+(?:(?:me|us)\s+)?(?:(?:a|the|this|my|new|training|presentation|video|spoken|opening|short)\s+){0,4}script\b/i.test(text)
      || SCRIPT_FROM_SOURCES.test(text));
  if (commission(request)) return requestsWrittenContent(message, 'reply');
  if (!/^(?:please |just |then )*(?:write|draft|re-?write|finish) (?:it|that|this)\b/i.test(request)
    || /\b(?:post|podcast|article|blog|newsletter|linkedin|bluesky|code)\b/i.test(request)) return false;
  const previous = history.slice(-SCRIPT_HISTORY_SCAN_LIMIT).reverse().find(turn => turn.role === 'user' && requestsWrittenContent(turn.content));
  return !!previous && commission(writingIntentText(dialogueRequestText(previous.content)));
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
  const freshPiece = LONG_FORM.test(request) && (DRAFT_VERB.test(request) || requestsComposition(request));
  const working = /\b(?:new|another|separate|second)\b/i.test(request) && freshPiece ? null : workingDraftNoteId(history);
  if (working) return { tool: 'update_note', noteId: working };
  return freshPiece ? { tool: 'create_note_draft' } : null;
}

export function unconfirmedNoteEditClaim(reply: string): boolean {
  const text = reply.replace(/[*_`]/g, '');
  return /^\s*(?:done|saved|updated|replaced|fixed)\b/i.test(text)
    || /\b(?:I(?:['’]ve|\s+have)?\s+(?:now\s+)?(?:saved|updated|applied|rewritten|replaced|fixed)|(?:changes|edits|amendments)\s+(?:are|have been)\s+(?:saved|applied)|(?:saved|updated)\s+(?:in|to)\s+(?:the|your)\s+note)\b/i.test(text);
}

/** A direct request to make tasks, not a question about tasks or a request for a list in chat. */
export function requestsTaskCreation(message: string): boolean {
  const text = writingIntentText(dialogueRequestText(message));
  if (draftRequestedInChat(text) || /\b(?:do not|don['’]?t|never|without|if|whether|example|read[- ]only|how to|task (?:list|template|report|summary|breakdown|board|description))\b/i.test(text)) return false;
  return /^(?:(?:now|please|just|then|(?:can|could|would|will) you|i (?:want|need|asked) you to)\s+)*(?:(?:create|add|raise|make)\s+(?:(?:the|this|these|those|that|a|an|my|new|all|of|follow[- ]up|inbox|plan)\s+){0,4}tasks?\b|(?:add|turn|put)\s+(?:that|this|these|those|the)\s+actions?\s+(?:(?:to|in) (?:my )?(?:plan|inbox) )?(?:as|into) (?:a )?tasks?\b)/i.test(text);
}

export function excludesTaskCreation(message: string): boolean {
  const text = writingIntentText(dialogueRequestText(message));
  return /\b(?:(?:do not|don['’]?t|never)\s+(?:create|add|raise|make)|without\s+(?:creating|adding|raising|making))\s+(?:(?:a|the|any|new|more|plan|inbox|these|those)\s+)*tasks?\b/i.test(text);
}

export function excludesNewResearch(message: string): boolean {
  const text = writingIntentText(dialogueRequestText(message));
  return /\b(?:do not|don['’]?t|never|without|while|whilst|already|waiting for)\b[^.!?;]*\b(?:research(?:ing)?|iris)\b/i.test(text)
    || /\b(?:iris is (?:already )?researching|research (?:is )?(?:already )?(?:in progress|running|underway))\b/i.test(text);
}

/** Only explicit additional deliverables keep the turn open after a confirmed Think save. */
export function additionalDraftWork(message: string): { notes: number; research: boolean; pieces?: string[]; repeatedPiece?: string } {
  const text = writingIntentText(dialogueRequestText(message));
  const counted = /\b(?:write|draft|produce|create|save)\s+(two|three|four|five|\d+)\s+(?:separate |different |new )?((?:(?:blog|linkedin|bluesky|think|newsletter) )?(?:drafts|notes|posts|articles|newsletters|scripts|documents))\b/i.exec(text);
  const count = counted?.[1]?.toLowerCase();
  const pair = /\b(?:write|draft|produce|create)\s+(?:a |an )?(blog post|newsletter|article|linkedin post|bluesky post)\s+and\s+(?:a |an )?(?:separate )?(blog post|newsletter|article|linkedin post|bluesky post)\b/i.exec(text);
  const notes = count ? ADDITIONAL_DRAFT_COUNTS.get(count) ?? Number(count) : pair ? PAIR_DRAFT_COUNT : SINGLE_DRAFT_COUNT;
  const research = !excludesNewResearch(message)
    && /(?:^|[.!?;]\s*|\b(?:and|then|also|please)\s+)(?:(?:ask|get|have) iris (?:to )?(?:research|investigate|check|look into)|(?:start|commission|run) (?:the |a |some )?research|research (?:the|this|it|that|whether))\b/i.test(text);
  return { notes: Number.isSafeInteger(notes) && notes > 0 ? notes : 1, research,
    ...(counted?.[PIECE_MATCH_INDEX] && notes > 1 && { repeatedPiece: counted[PIECE_MATCH_INDEX] }),
    ...(!count && pair && { pieces: pair.slice(1) }) };
}

/** A Podcast episode keeps its script and campaign outside the note body, so a successful save there is the requested write. */
const EPISODE_STAGE_WRITE_TOOLS = ['update_podcast_script', 'update_podcast_recording_teaser', 'update_podcast_campaign_image', 'replace_podcast_youtube_link'];
export function episodeStageSaved(succeededTools: ReadonlySet<string>): boolean {
  return EPISODE_STAGE_WRITE_TOOLS.some(tool => succeededTools.has(tool));
}

/** Discovery and capability metadata do not fulfil an offer to inspect saved content. */
export function readsOriginal(name: string): boolean {
  return name === 'fetch_web_page' || name === 'get_project_details' || name.startsWith('read_')
    && !['read_agents', 'read_skills', 'read_integrations', 'read_note_tags', 'read_diagram_versions',
      'read_note_blog_publication', 'read_discover_picks'].includes(name);
}

export interface ExecutionFollowThroughRepair {
  missingRead: boolean;
  promise: boolean;
  episode: boolean;
  missingWrite: string | null;
}

export function executionFollowThroughRepair(
  history: ConversationMessage[], userMessage: string, reply: string, completedTools: ReadonlySet<string>,
  expectedNoteEdit: boolean | string = false, noteEditsQueued = false, episode = false,
): ExecutionFollowThroughRepair | null {
  const expectedTool = expectedNoteEdit === true ? 'propose_note_edit' : expectedNoteEdit || null;
  if (noteEditsQueued && expectedTool !== 'create_task') return null;
  const previous = history.at(-1);
  const acceptedRead = /^(?:yes|yep|yeah|ok|okay|go ahead|do it)(?:,?\s+please)?[.!\s]*$/i.test(dialogueRequestText(userMessage))
    && previous?.role === 'assistant'
    && /\b(?:I\s+can|shall\s+I|would\s+you\s+like\s+me\s+to)\s+(?:re-?)?(?:check|read|verify|inspect|look\s+(?:at|into))\b/i.test(previous.content);
  const hasRead = [...completedTools].some(readsOriginal);
  const promise = /\bI(?:['’]m\s+going\s+to|\s+am\s+going\s+to|['’]ll|\s+will)\s+(?:now\s+)?(?:re[- ]?)?(?:read|check|verify|inspect|save|update|apply|write|edit|fix|create|add|remove)\b/i
    .test(reply.replace(/[*_`]/g, ''));
  const missingNoteEdit = expectedTool !== null && !completedTools.has(expectedTool);
  if ((!acceptedRead || hasRead) && !promise && !missingNoteEdit) return null;
  return { missingRead: acceptedRead && !hasRead, promise, episode, missingWrite: missingNoteEdit && !episode ? expectedTool : null };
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
  if (END_EXPLORATION.test(text) || requestsComposition(text) || DELIVERY.test(writingIntentText(text))) return 'deliver';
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

export function buildDialogueTurnPrompt(
  _history: ConversationMessage[], _userMessage: string, modeOverride?: DialogueTurnMode, persona?: string,
  raw: Readonly<Record<string, string | undefined>> = {},
): string {
  // Guidance the caller has not selected for the turn keeps every conditioned section; its headers are removed.
  const guidance = selectChatGuidance(raw);
  const required = (id: DialoguePromptId): string => {
    const text = guidance[id]?.trim();
    if (!text) throw new AiError(`Required dialogue guidance "${id}" is unavailable. No reply was generated.`);
    return text;
  };
  const policy = required('dialogue-policy-template')
    .replace('{{pacing}}', required(persona === 'brainstorming' ? 'dialogue-brainstorm-pacing' : 'dialogue-thinking-pacing'))
    .replace('{{example}}', required(persona === 'brainstorming' ? 'dialogue-brainstorm-example' : 'dialogue-interview-example'));
  // Only a structured caller decision may add a mode; free-form phrasing is interpreted by the model.
  const mode = modeOverride;
  const modeGuidanceId = mode === 'explore' ? 'dialogue-mode-explore'
    : mode === 'follow-up' ? 'dialogue-mode-follow-up'
      : mode === 'deliver' ? 'dialogue-mode-deliver'
        : mode === 'correction' ? 'dialogue-mode-correction' : undefined;
  return [
    policy,
    required('dialogue-spoken-input'),
    required('dialogue-intent-interpretation'),
    modeGuidanceId ? required(modeGuidanceId) : '',
  ].filter(Boolean).join('\n\n');
}

/** At most one repair call may be used by the conversation loop, before publishing a final reply. */
export function dialogueRepairInstruction(
  history: ConversationMessage[], userMessage: string, reply: string, reviewScope?: InViewReviewScope,
): 'dialogue-repair-clarify' | 'dialogue-repair-correction' | null {
  if (reviewScope === 'specification') return null;
  if (reviewScope === 'clarify') {
    const words = reply.trim().split(/\s+/).length;
    return (reply.match(/\?/g) ?? []).length === 1 && REVIEW_SCOPE_QUESTION.test(reply) && words <= MAX_CORRECTION_REPLY_WORDS
      ? null
      : 'dialogue-repair-clarify';
  }
  const mode = dialogueTurnMode(history, userMessage);
  if (mode !== 'correction') return null;
  const plain = reply.replace(/[*_`]/g, '').trim();
  const words = plain.split(/\s+/).filter(Boolean).length;
  if (words <= MAX_CORRECTION_REPLY_WORDS) return null;
  return 'dialogue-repair-correction';
}
