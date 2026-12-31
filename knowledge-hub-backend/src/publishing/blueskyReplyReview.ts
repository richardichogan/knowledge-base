import type { Pool } from 'pg';
import { createMemory } from '../ai/athenaMemory.js';
import { getFoundryClient } from '../ai/foundryClient.js';
import { effectiveOperationalGuidance } from '../ai/operationalGuidance.js';
import { requestEditorialJson } from './editorial.js';
import { event, transaction } from './store.js';

const MIN_OCCURRENCES = 3;
const REVIEW_OUTPUT_TOKENS = 1200;
const MIN_PHRASE_LENGTH = 4;
const MAX_PHRASE_LENGTH = 80;

export async function reviewBlueskyReplyTics(db: Pool): Promise<number> {
  try {
    const replies = (await db.query<{ id: string; copy: string }>(`SELECT d.id,d.copy
      FROM bluesky_reply_drafts d JOIN publishing_deliveries p
        ON p.identity='bluesky-reply:' || d.id::text AND p.destination='bluesky' AND p.status='sent' AND p.version=d.version
      WHERE d.copy IS NOT NULL
      ORDER BY p.published_at DESC NULLS LAST,d.id LIMIT 100`)).rows;
    const [instructions, template] = await Promise.all([
      effectiveOperationalGuidance(db, 'bluesky-reply-tic-review'),
      effectiveOperationalGuidance(db, 'bluesky-reply-tic-guidance-template'),
    ]);
    if (!instructions.trim() || !template.includes('{{phrase}}')) throw new Error('Reply review guidance is unavailable or invalid.');
    const result = replies.length < MIN_OCCURRENCES ? { phrases: [] } : await requestEditorialJson(
      getFoundryClient('bluesky-replies'), instructions, { replies }, REVIEW_OUTPUT_TOKENS,
      { name: 'bluesky_reply_tics', schema: { type: 'object', additionalProperties: false, required: ['phrases'],
        properties: { phrases: { type: 'array', items: { type: 'string' } } } } });
    if (!Array.isArray(result.phrases) || !result.phrases.every(phrase => typeof phrase === 'string')) {
      throw new Error('Reply review returned invalid findings.');
    }
    const candidates = [...new Set(result.phrases.map(phrase => phrase.trim().toLocaleLowerCase('en-GB')))];
    const findings = candidates.filter(phrase => phrase.length >= MIN_PHRASE_LENGTH && phrase.length <= MAX_PHRASE_LENGTH
      && /^[\p{L}\p{N}'’ -]+$/u.test(phrase))
      .map(phrase => ({ phrase, replyIds: replies.filter(reply => reply.copy.toLocaleLowerCase('en-GB').includes(phrase)).map(reply => reply.id) }))
      .filter(finding => finding.replyIds.length >= MIN_OCCURRENCES);
    return await transaction(db, async client => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('bluesky-reply-tic-review'))");
      const added: Array<{ phrase: string; replyIds: string[]; memoryId: string }> = [];
      for (const finding of findings) {
        if ((await client.query('SELECT 1 FROM bluesky_reply_tics WHERE phrase=$1', [finding.phrase])).rowCount) continue;
        const memory = await createMemory(client, { kind: 'instruction', scopeType: 'feature', scopeValue: 'bluesky-reply-direction',
          status: 'active', origin: 'weekly', content: template.replaceAll('{{phrase}}', finding.phrase),
          sourceExcerpt: `Recurring in ${finding.replyIds.length} confirmed sent replies.` });
        await client.query('INSERT INTO bluesky_reply_tics(phrase,memory_id) VALUES($1,$2)', [finding.phrase, memory.id]);
        added.push({ ...finding, memoryId: memory.id });
      }
      await event(client, null, 'publisher', 'bluesky-reply-language-reviewed', {
        repliesReviewed: replies.length, findings, added, rejectedCandidates: candidates.length - findings.length,
      });
      return added.length;
    });
  } catch (error) {
    await event(db, null, 'publisher', 'bluesky-reply-language-review-failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
