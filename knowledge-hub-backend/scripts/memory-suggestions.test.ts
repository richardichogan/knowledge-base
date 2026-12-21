import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Pool } from 'pg';
import { FoundryClient } from '../src/ai/foundryClient.js';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { runWeeklyMemoryReview } from '../src/ai/memorySuggestions.js';
import { buildStandingInstructionsBlock } from '../src/ai/athenaMemory.js';
import { chatCoreGuidanceRows } from './fixtures/chatCoreGuidance.js';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

// The correction-learning rules are seeded guidance; read the shipped seed as fixture data.
const guidanceSeeds = new Map([...(await readFile(new URL('../src/db/migrations/218_content_ai_prompt_guidance.sql', import.meta.url), 'utf8'))
  .matchAll(/\$prompt\$([\s\S]*?)\$prompt\$, 'feature', '([^']+)', 'active'/g)].map(match => [match[2]!, match[1]!]));

test('saved preferences govern relevant work, while liked long replies are optional rather than a conversational template', async () => {
  const db = new Pool();
  const queries: string[] = [];
  const query = mock.method(db, 'query', async (sql: string, values?: unknown[]) => {
    queries.push(sql);
    const framing = chatCoreGuidanceRows(sql, values);
    if (framing) return framing;
    return { rows: sql.includes("kind = 'instruction'")
      ? [{ id: 'instruction', content: 'Use a fenced block for a requested coding prompt.', scope_type: 'output', scope_value: 'GHCP prompt' }]
      : sql.includes("kind = 'example'") ? [{ id: 'example', content: 'An old lengthy deliverable.', scope_type: 'persona', scope_value: 'general' }] : [] };
  });
  try {
    const conversation = await buildStandingInstructionsBlock(db, { persona: 'general', includeExamples: false });
    assert.match(conversation, /current request and chosen review depth govern this turn/);
    assert.match(conversation, /when producing: GHCP prompt/);
    assert.doesNotMatch(conversation, /old lengthy|always follow|match their structure/);
    assert.ok(!queries.some(sql => sql.includes("kind = 'example'")));
    const output = await buildStandingInstructionsBlock(db, { persona: 'general', includeExamples: true });
    assert.match(output, /An old lengthy deliverable/);
    assert.match(output, /do not set review depth, reply length, current facts, or permission to act/);
  } finally { query.mock.restore(); await db.end(); }
});

test('an unrelated workstream withholds only its saved facts, not user rules or instructions', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE athena_memories (
      id text, kind text, content text, scope_type text, scope_value text, status text,
      created_at timestamptz DEFAULT now(), last_applied_at timestamptz,
      updated_at timestamptz DEFAULT now(), origin text, source_session_id text,
      source_excerpt text, revision integer DEFAULT 1
    )`);
    await db.query(`INSERT INTO athena_memories(id,kind,content,scope_type,scope_value,status) VALUES
      ('fact','memory','Project background fact','project','project-a','active'),
      ('rule','rule','Project rule','project','project-a','active'),
      ('instruction','instruction','Project instruction','project','project-a','active'),
      ('global','memory','Global fact','global',NULL,'active')`);
    const pool = { query: (sql: string, values?: unknown[]) => db.query(sql, values) } as unknown as Pool;
    const selected = await buildStandingInstructionsBlock(pool, { projectId: 'project-a', includeExamples: false, excludeProjectMemories: true });
    assert.doesNotMatch(selected, /Project background fact/);
    assert.match(selected, /Project rule/);
    assert.match(selected, /Project instruction/);
    assert.match(selected, /Global fact/);
    const retained = await buildStandingInstructionsBlock(pool, { projectId: 'project-a', includeExamples: false });
    assert.match(retained, /Project background fact/);
  } finally { await db.close(); }
});

test('memory selection keeps rules and scoped preferences, fills the budget by relevance and names what it left out', async () => {
  const db = new Pool();
  const applied: string[][] = [];
  const query = mock.method(db, 'query', async (sql: string, values?: unknown[]) => {
    const framing = chatCoreGuidanceRows(sql, values);
    if (framing) return framing;
    if (sql.includes('last_applied_at = NOW()')) applied.push(values?.[0] as string[]);
    if (sql.includes("kind = 'instruction'")) return { rows: [
      { id: 'podcast', kind: 'instruction', content: 'Podcast show notes list every guest before the topics. '.repeat(30), scope_type: 'global', scope_value: null },
      { id: 'blog', kind: 'instruction', content: 'Blog posts use British English and short paragraphs. '.repeat(30), scope_type: 'global', scope_value: null },
      { id: 'persona', kind: 'instruction', content: 'Keep replies playful.', scope_type: 'persona', scope_value: 'general' },
    ] };
    if (sql.includes("kind = 'example'")) return { rows: [{ id: 'liked', kind: 'example', content: 'A liked reply. '.repeat(400), scope_type: 'persona', scope_value: 'general' }] };
    if (sql.includes("kind IN ('memory', 'rule')")) return { rows: [{ id: 'rule', kind: 'rule', content: 'Never publish without approval.', scope_type: 'global', scope_value: null }] };
    return { rows: [] };
  });
  try {
    let counts: { kept: number; withheld: number; items: Array<{ id: string; kept: boolean; reason: string }> } | undefined;
    const selected = await buildStandingInstructionsBlock(db, { persona: 'general', includeExamples: true,
      selection: { budget: 600, query: 'Draft the blog post about Fabric', onSelected: c => { counts = c; } } });
    assert.match(selected, /Never publish without approval/);
    assert.match(selected, /Keep replies playful/);
    assert.match(selected, /British English/);
    assert.doesNotMatch(selected, /Podcast show notes|A liked reply/);
    assert.match(selected, /2 other saved items[\s\S]*list_memories/);
    assert.equal(counts?.kept, 3);
    assert.equal(counts?.withheld, 2);
    assert.deepEqual(counts?.items.map(({ id, kept, reason }) => ({ id, kept, reason })), [
      { id: 'rule', kept: true, reason: 'always: rule' },
      { id: 'persona', kept: true, reason: 'always: persona scope' },
      { id: 'blog', kept: true, reason: 'relevance rank 1' },
      { id: 'podcast', kept: false, reason: 'over budget (relevance rank 2)' },
      { id: 'liked', kept: false, reason: 'over budget (liked reply 1)' },
    ], 'each record is listed with why it was sent or withheld');
    assert.deepEqual(applied.at(-1)?.slice().sort(), ['blog', 'persona', 'rule']);

    const everything = await buildStandingInstructionsBlock(db, { persona: 'general', includeExamples: true });
    assert.match(everything, /Podcast show notes[\s\S]*British English[\s\S]*A liked reply/);
    assert.doesNotMatch(everything, /other saved items/);
  } finally { query.mock.restore(); await db.end(); }
});

test('the profile migration replaces only the exact active legacy delivery preference and is idempotent', async () => {
  const db = new PGlite();
  const legacy = "On open-ended or creative asks, produce output first with assumptions briefly stated, then iterate — don't withhold output just to ask a clarifying question unless the task genuinely cannot proceed without one.";
  try {
    await db.exec('CREATE TABLE athena_memories(id text, kind text, status text, content text, updated_at timestamptz)');
    for (const row of [
      ['profile', 'profile', 'active', `Preserve personal facts.\n${legacy}\nPreserve output formatting.`],
      ['paused', 'profile', 'paused', legacy],
      ['instruction', 'instruction', 'active', legacy],
      ['custom', 'profile', 'active', 'My independently edited profile must stay unchanged.'],
    ]) await db.query('INSERT INTO athena_memories(id, kind, status, content) VALUES ($1,$2,$3,$4)', row);
    const migration = await readFile(new URL('../src/db/migrations/098_conversational_profile.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    const { rows } = await db.query<{ id: string; content: string }>('SELECT id, content FROM athena_memories ORDER BY id');
    const profile = rows.find(row => row.id === 'profile')!.content;
    assert.match(profile, /Preserve personal facts\.\nOn open-ended/);
    assert.match(profile, /conversational thinking partner/);
    assert.match(profile, /not ask repetitive or token questions/);
    assert.match(profile, /Preserve output formatting\.$/);
    assert.equal(rows.find(row => row.id === 'paused')!.content, legacy);
    assert.equal(rows.find(row => row.id === 'instruction')!.content, legacy);
    assert.equal(rows.find(row => row.id === 'custom')!.content, 'My independently edited profile must stay unchanged.');
    const again = await db.exec(migration);
    assert.equal(again[0]?.affectedRows, 0);
  } finally { await db.close(); }
});

test('correction learning pairs user evidence with the preceding reply and only saves traceable suggestions for approval', async () => {
  const db = new Pool();
  const user = 'Ask about my intended outcome before designing the specification.';
  const writes: unknown[][] = [];
  let exchangesQuery = '';
  const query = mock.method(db, 'query', async (sql: string, values?: unknown[]) => {
    if (sql.includes("scope_type='feature'")) {
      const content = guidanceSeeds.get(String(values?.[0]));
      return { rows: content ? [{ content }] : [] };
    }
    if (sql.includes('FROM ai_chat_messages m')) {
      exchangesQuery = sql;
      return { rows: Array.from({ length: 5 }, () => ({
        content: user, prior_reply: 'No questions needed. I completed everything.',
        persona: 'demo_designer', session_id: '11111111-1111-4111-8111-111111111111',
      })) };
    }
    if (sql.includes('INSERT INTO athena_memories')) {
      writes.push(values ?? []);
      return { rows: [{ id: 'memory-one' }] };
    }
    return { rows: [] };
  });
  const completion = mockFoundry(mock, 'chat', async (_model, messages) => {
    const prompt = JSON.stringify(messages);
    assert.ok(prompt.includes('No questions needed. I completed everything.'));
    assert.ok(prompt.includes(user));
    assert.ok(prompt.includes('software defects'));
    assert.ok(prompt.includes('one-off permission'));
    return JSON.stringify([
      { instruction: 'Explore the intended outcome before spec design.', scope: 'persona', evidence: user, messageIndex: 0 },
      { instruction: 'Trust completion claims.', scope: 'global', evidence: 'I completed everything.', messageIndex: 0 },
    ]);
  });
  try {
    assert.equal(await runWeeklyMemoryReview(db), 1);
    assert.match(exchangesQuery, /a\.session_id = m\.session_id/);
    assert.match(exchangesQuery, /a\.id < m\.id/);
    assert.ok(writes[0]?.includes('suggested'));
    assert.ok(writes[0]?.includes('demo_designer'));
    assert.ok(writes[0]?.includes('11111111-1111-4111-8111-111111111111'));
    assert.ok(writes[0]?.includes(user));
  } finally { completion.mock.restore(); query.mock.restore(); await db.end(); }
});

test('invalid learning responses fail explicitly rather than looking like a successful empty review', async () => {
  const db = new Pool();
  const query = mock.method(db, 'query', async (sql: string) => ({
    rows: sql.includes('FROM ai_chat_messages m')
      ? Array.from({ length: 5 }, () => ({ content: 'Correction', prior_reply: null, persona: 'general', session_id: 'session' }))
      : [],
  }));
  const completion = mock.method(FoundryClient.prototype, 'chat', async () => 'not valid JSON');
  try {
    await assert.rejects(runWeeklyMemoryReview(db), /invalid suggestion list/);
  } finally { completion.mock.restore(); query.mock.restore(); await db.end(); }
});
