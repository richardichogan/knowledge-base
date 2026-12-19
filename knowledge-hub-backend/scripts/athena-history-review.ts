/**
 * Read-only census of retained Chat evidence. No application startup, prompts, model calls or writes.
 * DATABASE_URL=... node --import tsx/esm scripts/athena-history-review.ts --read-only [--ids]
 */
import { Client } from 'pg';
import { dialogueRequestText } from '../src/ai/dialoguePolicy.js';
import { failedToolResult } from '../src/ai/chatFailures.js';
import { excludedSafeUserContent } from '../src/services/knowledge/historyScrub.js';

interface Message {
  session: string;
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: string[] | null;
  incomplete: boolean;
  receipt: string | null;
  traced: boolean;
  complete: boolean;
}

interface TraceRow {
  id: string;
  message: string | null;
  status: string;
  complete: boolean;
  tool: string | null;
  result: unknown;
}

type Counts = Record<string, number>;
function count(counts: Counts, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

const topics = {
  blog: /\b(?:blog|quick take|article|headline)s?\b/,
  newsletter: /\bnewsletter|weekly digest\b/,
  social: /\b(?:linkedin|bluesky|bsky|social post)\b/,
  script: /\b(?:script|voiceover|autocue|presentation|teleprompter)s?\b/,
  podcast: /\b(?:podcast|show notes|episode)s?\b/,
  evidence: /\b(?:research|source|find|read|look up|search|evidence|verify|citations?)\b/,
  editing: /\b(?:note|edit|re-?write|update|replace|amend|draft|save|correct|change)s?\b/,
  tasks: /\b(?:task|briefing|agenda|reminder|meeting|follow.up)s?\b/,
  design: /\b(?:diagram|design|blueprint|specification|canvas|visual)s?\b/,
  discussion: /\b(?:think|opinion|discuss|ideas?|thoughts?|what if|why|how)\b/,
};
function terms(request: string): Set<string> {
  const words = request.replace(/https?:\/\/\S+/g, '').match(/[\p{L}\d]+/gu) ?? [];
  return new Set(words.filter(word => !/^(?:a|an|the|you|i|me|please|can|could|would|want|do|to|in|of|it|my|for|on|that|this|again|just|and|with|from|what|how|have|is|are|we|your|let|us)$/.test(word))
    .map(word => word.replace(/^(?:draft|create|produce|write|put|generate|compose)$/, 'write')
      .replace(/^(?:amend|update|fix|edit|change|rewrite|correct)$/, 'edit')));
}

async function review(db: Client, ids: boolean) {
  const census = (await db.query(`SELECT now() AS snapshot, min(created_at) AS oldest, max(created_at) AS newest,
    max(id) AS last_id, count(*)::int AS messages, count(DISTINCT session_id)::int AS populated,
    (SELECT count(*)::int FROM ai_chat_sessions) AS sessions,
    (SELECT count(*)::int FROM ai_chat_sessions WHERE pending_turn IS NOT NULL) AS pending,
    (SELECT count(*)::int FROM ai_turn_traces WHERE expires_at > now()) AS traces
    FROM ai_chat_messages`)).rows[0];
  const totals: Counts = {};
  const receipts: Counts = {};
  const requestsByTopic: Counts = {};
  const repeatPairs: [string, string][] = [];
  const recent: { id: string; words: Set<string> }[] = [];
  const flags = new Map<string, { messages: string[]; sessions: Set<string> }>();
  const flag = (name: string, row: Message): void => {
    const group = flags.get(name) ?? { messages: [], sessions: new Set<string>() };
    group.messages.push(row.id);
    group.sessions.add(row.session);
    flags.set(name, group);
  };
  let previous: Message | undefined;
  let currentSession: string | undefined;
  let lastRequest = '';
  await db.query(`DECLARE history NO SCROLL CURSOR FOR
    SELECT m.id::text, m.session_id AS session, m.role, m.content, m.sources,
      m.context_used->>'turnIncomplete'='true' AS incomplete, m.note_edit_receipt->>'state' AS receipt,
      t.complete IS NOT NULL AS traced, t.complete
    FROM ai_chat_messages m LEFT JOIN LATERAL (
      SELECT bool_or(capture_complete) AS complete FROM ai_turn_traces
      WHERE assistant_message_id=m.id AND session_id=m.session_id AND expires_at>now()
    ) t ON true ORDER BY m.session_id, m.id`);
  for (;;) {
    const page = await db.query<Message>('FETCH 100 FROM history');
    if (!page.rows.length) break;
    for (const row of page.rows) {
      if (row.session !== currentSession) {
        currentSession = row.session;
        count(totals, 'populated');
        lastRequest = '';
        recent.length = 0;
      }
      const adjacent = previous?.session === row.session && previous.role === 'user' && row.role === 'assistant';
      if (previous?.role === 'user' && !adjacent) flag('noAdjacentReply', previous);
      count(totals, row.role);
      const text = row.content.trim();
      if (row.role === 'user') {
        const request = dialogueRequestText(excludedSafeUserContent(text) ?? '').replace(/\s*\(Requested action[^)]*\)\s*$/i, '').trim().toLowerCase();
        if (!request || /^design proposal [\da-f-]+: accepted\./.test(request)) {
          count(totals, request ? 'designAcceptances' : 'withoutSafeRequest');
          previous = undefined;
          continue;
        }
        const brief = request.split('\n')[0]!.slice(0, 1200);
        let matched = false;
        for (const [name, signal] of Object.entries(topics)) {
          if (signal.test(brief)) { count(requestsByTopic, name); matched = true; }
        }
        if (!matched) count(requestsByTopic, 'unclassified');
        const words = terms(brief);
        const earlier = words.size >= 3 && words.size <= 60 && recent.find(item => {
          const overlap = [...words].filter(word => item.words.has(word)).length;
          return overlap >= 3 && overlap / Math.min(words.size, item.words.size) >= 0.75
            && overlap / Math.max(words.size, item.words.size) >= 0.45;
        });
        if (request.length >= 15 && request === lastRequest) flag('repeatedRequest', row);
        else if (earlier) {
          flag('possibleRephrase', row);
          repeatPairs.push([earlier.id, row.id]);
        }
        if (recent.length && /\b(?:try again|do (?:it|that|what i (?:asked|told))|get on with it|still (?:not|wrong|missing|waiting)|just (?:save|update|write|change)|where(?:['’]s| is) (?:it|the (?:note|draft|post))|not (?:a request|asking|what)|(?:second|third) time|how many times|once again|nothing (?:changed|happened))\b/.test(brief)) flag('possibleRetry', row);
        recent.unshift({ id: row.id, words });
        if (recent.length > 8) recent.pop();
        if (/\b(?:not what i|i (?:already |just )?(?:told|asked) you|you (?:still |just )?(?:ignored|didn['’]?t|haven['’]?t|forgot|missed|misunderstood)|why (?:didn['’]?t|haven['’]?t) you|you were supposed to|that['’]?s wrong)\b/.test(request)) flag('possibleCorrection', row);
        if (/^(?:what|why|huh|what happened|what do you mean)[!?. ]*$|^\?{2,}$/.test(request)) flag('shortClarification', row);
        lastRequest = request;
      } else {
        count(totals, adjacent ? 'adjacentReplies' : 'otherAssistantMessages');
        count(totals, row.complete ? 'captured' : row.traced ? 'partialTrace' : 'noTrace');
        if (row.receipt) count(receipts, row.receipt);
        if (row.incomplete) flag('markedIncomplete', row);
        if (row.receipt && row.receipt !== 'saved') flag('editorNotFullySaved', row);
        if (!text) flag('empty', row);
        if (/\b(?:could not finish|wasn['’]?t able to finish|couldn['’]?t finish|didn['’]?t manage to finish|didn['’]?t pass|did not pass|still falls short|not delivered to its destination|could not pass the note|couldn['’]?t get those edits|couldn['’]?t confirm delivery|not been saved|no edits were queued|nothing was saved|save did not succeed)\b/i.test(text)) flag('failureLanguage', row);
        if (/^(?:quote the user|a selected source has not|the original has not|use the exact draftRef|invalid internal research continuation)|\[\[draft:[\da-f-]+\]\]/i.test(text)) flag('internalDiagnosticOrHandle', row);
        if (adjacent && row.sources?.some(tool => ['create_note_draft', 'update_note'].includes(tool))
          && !row.receipt && !/\/think\?noteId=/i.test(text) && text.length > 800) flag('longReplyAfterNoteToolWithoutLink', row);
        if (adjacent && row.sources?.includes('propose_note_edit') && !row.receipt) flag('proposalToolWithoutReceipt', row);
        if (adjacent && (row.sources ?? []).every(name => name === 'load_tools') && /\b(?:i(?:['’]ll| will) (?:now )?(?:check|apply|update|save|write|research)|(?:rewrite|research|job) is (?:still )?running)\b/i.test(text)) flag('promiseOrProgressWithoutAction', row);
      }
      previous = row;
    }
  }
  if (previous?.role === 'user') flag('noAdjacentReply', previous);
  const statuses: Counts = {};
  const tools: Counts = {};
  const failures: Counts = {};
  const traceTotals: Counts = {};
  const traceFailures = new Set<string>();
  const repeated = new Set<string>();
  const laterDraft = new Set<string>();
  const failedDraft = new Set<string>();
  const affectedIds = new Set<string>();
  let current = '';
  const seenErrors = new Set<string>();
  await db.query(`DECLARE results NO SCROLL CURSOR FOR
    SELECT t.id,t.assistant_message_id::text AS message,t.status,t.capture_complete AS complete,
      e.payload->>'name' AS tool,e.payload->'content' AS result FROM ai_turn_traces t
    LEFT JOIN ai_turn_trace_events e ON e.trace_id=t.id AND e.kind='tool.result'
    WHERE t.expires_at>now() ORDER BY t.id,e.sequence`);
  for (;;) {
    const page = await db.query<TraceRow>('FETCH 50 FROM results');
    if (!page.rows.length) break;
    for (const row of page.rows) {
      if (row.id !== current) {
        current = row.id;
        seenErrors.clear();
        count(statuses, row.status);
        count(traceTotals, 'traces');
        if (!row.complete) count(traceTotals, 'partial');
        if (!row.message) count(traceTotals, 'unlinked');
      }
      if (!row.tool) continue;
      count(traceTotals, 'results');
      let result = row.result;
      if (typeof result === 'string') {
        try { result = JSON.parse(result); }
        catch { count(traceTotals, 'unstructured'); continue; }
      }
      if (!result || typeof result !== 'object') { count(traceTotals, 'unstructured'); continue; }
      if (row.tool === 'draft_public_content' && failedDraft.has(current) && 'draftRef' in result
        && typeof result.draftRef === 'string' && !failedToolResult(result)) laterDraft.add(current);
      if (!failedToolResult(result)) continue;
      traceFailures.add(current);
      if (row.message) affectedIds.add(row.message);
      if (row.tool === 'draft_public_content') failedDraft.add(current);
      count(traceTotals, 'failedResults');
      count(tools, /^[a-z][a-z_]{1,63}$/.test(row.tool) ? row.tool : 'other');
      const error = 'error' in result ? String(result.error) : '';
      const category = /^Quote the user/i.test(error) ? 'unverifiedQuotation'
        : /(?:original|source) has not been read in full/i.test(error) ? 'missingOriginal'
        : /not permission to rewrite/i.test(error) ? 'rewriteScope'
        : /independent reviewer/i.test(error) ? 'reviewRejection'
        : /must match exactly|don['’]t match the note/i.test(error) ? 'editMismatch'
        : /exact draftRef/i.test(error) ? 'reviewedCopyMismatch' : 'other';
      count(failures, category);
      if (error) {
        const key = JSON.stringify([row.tool, error]);
        if (seenErrors.has(key)) repeated.add(current);
        seenErrors.add(key);
      }
    }
  }
  if ((totals.user ?? 0) + (totals.assistant ?? 0) !== census.messages || (totals.populated ?? 0) !== census.populated
    || (traceTotals.traces ?? 0) !== census.traces) throw new Error('Incomplete history scan; not reporting partial coverage.');
  const retrieval = (await db.query(`SELECT count(*)::int AS audits, count(DISTINCT assistant_message_id)::int AS linked,
    count(*) FILTER (WHERE partial)::int AS partial, count(*) FILTER (WHERE cardinality(budget_exhausted)>0)::int AS exhausted,
    count(*) FILTER (WHERE found_count>0 AND read_count=0)::int AS found_without_read,
    count(*) FILTER (WHERE unverified_quotes>0)::int AS unverified_quotes
    FROM knowledge_turn_audit`)).rows[0];
  const jobs = (await db.query(`SELECT j.specialist, j.status, count(*)::int AS jobs,
    count(*) FILTER (WHERE j.specialist='chat-researcher' AND n.id IS NOT NULL)::int AS retained_research_notes,
    count(*) FILTER (WHERE j.specialist='chat-researcher' AND j.error LIKE 'No public query was sent:%')::int AS boundary_stops
    FROM agent_jobs j LEFT JOIN notes n ON n.id=j.id
    WHERE j.conversation_id IS NOT NULL OR j.requested_by='chat' OR j.specialist='chat-researcher'
    GROUP BY 1,2 ORDER BY 1,2`)).rows;
  const feedback = (await db.query('SELECT rating, count(*)::int AS entries FROM athena_feedback GROUP BY rating ORDER BY rating')).rows;
  const alternates = (await db.query(`SELECT count(*)::int AS replies, count(*) FILTER (WHERE trim(content)='')::int AS empty FROM chat_alternates`)).rows[0];
  return { census, totals, requestsByTopic, ...(ids && { repeatPairs }), receipts, feedback, alternates, retrieval, jobs,
    traces: { ...traceTotals, statuses, toolsWithErrors: tools, failures, withFailedResult: traceFailures.size,
      repeatedIdenticalError: repeated.size, failedWriter: failedDraft.size, laterWriterReference: laterDraft.size,
      ...(ids && { failedResultMessageIds: [...affectedIds] }) },
    signalsNotVerdicts: Object.fromEntries([...flags].map(([key, group]) => [key,
      { messages: group.messages.length, sessions: group.sessions.size, ...(ids && { ids: group.messages }) }])) };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!process.env.DATABASE_URL || !args.includes('--read-only') || args.some(arg => !['--read-only', '--ids'].includes(arg))) {
    throw new Error('Requires DATABASE_URL and --read-only; optionally supply --ids for local message references.');
  }
  const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 15_000, statement_timeout: 60_000 });
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      const report = await review(db, args.includes('--ids'));
      console.log(JSON.stringify(report));
    } finally { await db.query('ROLLBACK'); }
  } finally { await db.end(); }
}

main().catch((error: unknown) => {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code)
    : error instanceof Error && error.message.startsWith('Incomplete history scan') ? 'coverage mismatch' : 'unknown';
  console.error(`Athena history review failed (${code}). Check DATABASE_URL, read access and --read-only.`);
  process.exitCode = 1;
});
