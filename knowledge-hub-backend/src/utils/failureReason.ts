import { KnowledgeHubError } from '../types/errors.js';

const MAX_REASON_CHARS = 600;
const HIDDEN = '[hidden]';

/** The reason stays; anything that grants access does not: signed-link parts, keys, tokens and passwords. */
function withoutCredentials(text: string): string {
  return text
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s:/@]+:[^\s@/]+@/gi, `$1${HIDDEN}@`)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${HIDDEN}`)
    .replace(/\b(sig|se|sp|sv|token|access_token|refresh_token|id_token|api[-_]?key|apikey|subscription[-_]?key|key|password|pwd|secret|client_secret|code)=[^&\s"']+/gi, `$1=${HIDDEN}`)
    .replace(/\b(password|pwd|secret|api[-_ ]?key|token)(["']?\s*[:=]\s*["']?)[^\s"',;}]{4,}/gi, `$1$2${HIDDEN}`);
}

/**
 * What actually went wrong, for showing to the user. A typed error already says it; any other fault is reported
 * with its own message after `lead`, so the user never sees "unexpected error" with the cause only in the server logs.
 */
export function failureReason(error: unknown, lead: string): string {
  if (error instanceof KnowledgeHubError) return error.message;
  const raw = error instanceof Error ? `${error.name && error.name !== 'Error' ? `${error.name}: ` : ''}${error.message}`
    : typeof error === 'string' ? error : '';
  const reason = withoutCredentials(raw).replace(/\s+/g, ' ').trim().slice(0, MAX_REASON_CHARS).replace(/[.\s]+$/, '');
  return reason === '' ? `${lead}, and it gave no reason.` : `${lead}: ${reason}.`;
}
