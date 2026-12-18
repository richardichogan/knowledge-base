import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { getDb } from '../src/db/db.js';
import { discoverRouter, type DiscoverItem } from '../src/routes/discover.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { CONTENT_FORMATS, formatFitSql } from '../src/integrations/cms/formatFit.js';
import { isMicrosoftRelevant } from '../src/utils/microsoftRelevance.js';
import { buildRelevanceSystemPrompt, classifySourceAuthority, SOURCE_AUTHORITY_WEIGHTS } from '../src/integrations/cms/articleScoringPrompt.js';
import { interestSql, learnedSourceSql } from '../src/services/discoverInterests.js';
import { buildDiscoverRoundup } from '../src/ai/morningBriefing.js';
import { discoverRankSql, MICROSOFT_AI_PRIORITY } from '../src/integrations/cms/discoverRank.js';
import { availableDestinationsSql } from '../src/services/discoverPublishingAvailability.js';
import { getDiscoverPicks } from '../src/services/discoverPicks.js';
import { publishingAvailabilitySchema } from './discover-availability-fixture.js';
import { operationsGuidanceDb } from './fixtures/operationsKnowledgeGuidance.js';
import type { Pool } from 'pg';

test('publishing availability distinguishes destinations and requires evidence', async () => {
  const db = new PGlite();
  const item = '00000000-0000-4000-8000-000000000001';
  const topic = '00000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`CREATE TABLE content_items(id UUID PRIMARY KEY, metadata JSONB, workflow_state TEXT);
      CREATE TABLE sync_state(source TEXT, last_sync_at TIMESTAMPTZ, last_cursor TEXT);
      ${publishingAvailabilitySchema}`);
    await db.query("INSERT INTO content_items VALUES ($1,'{}','published')", [item]);
    await db.query(`INSERT INTO sync_state VALUES ('discover-picks', NOW(), $1)`, [JSON.stringify({
      generatedAt: new Date().toISOString(), trigger: 'manual', picks: [{ id: item, title: 'Source', workflowState: 'published', angle: 'Angle' }], removed: 0, note: null,
    })]);
    const available = async () => (await db.query<{ value: string[] }>(
      `SELECT ${availableDestinationsSql('ci')} AS value FROM content_items ci WHERE id=$1`, [item])).rows[0]!.value;
    assert.deepEqual(await available(), ['blog', 'linkedin', 'bluesky'], 'ambiguous legacy Published state is not evidence');
    let picks = await getDiscoverPicks(db as unknown as Pool);
    assert.deepEqual(picks?.picks[0]?.availableDestinations, ['blog', 'linkedin', 'bluesky'], 'unused social destinations keep the pick');
    await db.query("INSERT INTO publishing_sources VALUES ($1,$2)", [item, topic]);
    await db.query("INSERT INTO publishing_drafts VALUES ($1,'linkedin','approved'), ($1,'blog','pending')", [topic]);
    assert.deepEqual(await available(), ['blog', 'bluesky'], 'approval removes only its destination');
    picks = await getDiscoverPicks(db as unknown as Pool);
    assert.equal(picks?.picks.length, 0, 'Today drops a pick once either social destination is scheduled');
    await db.query("INSERT INTO publishing_deliveries VALUES ($1,'draft','bluesky','sent')", [topic]);
    assert.deepEqual(await available(), ['blog'], 'sent delivery removes only its destination');
    picks = await getDiscoverPicks(db as unknown as Pool);
    assert.equal(picks?.picks.length, 0, 'Today drops a pick when no social destination remains');
    await db.query("UPDATE content_items SET metadata='{\"blogPost\":{\"status\":\"posted\"}}' WHERE id=$1", [item]);
    assert.deepEqual(await available(), [], 'all destinations are unavailable after confirmed publication');
    await db.exec("DELETE FROM publishing_drafts; DELETE FROM publishing_deliveries");
    await db.query("UPDATE content_items SET metadata='{}' WHERE id=$1", [item]);
    assert.deepEqual(await available(), ['blog', 'linkedin', 'bluesky'], 'withdrawn approval makes its destination available again');
  } finally { await db.close(); }
});

test('Microsoft AI receives twice the official Microsoft ranking weight without bypassing relevance or freshness', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE content_items(id integer, url text, metadata jsonb, relevance_score real, published_at timestamptz);
      INSERT INTO content_items VALUES
      (1,'https://microsoft.ai/news/model/','{}',0.8,NOW()),
      (2,'https://www.microsoft.com/en-us/research/blog/model/','{"sourceAuthorityTier":"Microsoft/GitHub Official"}',0.8,NOW()),
      (3,'https://microsoft.ai.evil.example/news/model/','{"sourceAuthorityTier":"Microsoft/GitHub Official","sourceTitle":"Microsoft AI"}',0.8,NOW()),
      (4,'https://microsoft.ai/news/old/','{}',0.8,NOW()-INTERVAL '30 days'),
      (5,'https://microsoft.ai/news/weak/','{}',0.1,NOW()),
      (6,'https://external.example/post','{"sourceUrl":"https://microsoft.ai/blog/"}',0.8,NOW()),
      (7,'https://other.example/post','{"discoverySourceKind":"website","sourceAuthorityTier":"Microsoft/GitHub Official"}',0.8,NOW());`);
    const weights = discoverRankSql('ci', '$1');
    const { rows } = await db.query<{ id: number; rank: number; authority: number }>(
      `SELECT ci.id, ${weights.rank} AS rank, ${weights.authority} AS authority FROM content_items ci ORDER BY ci.id`, [7]);
    const rank = (id: number) => Number(rows.find(row => row.id === id)!.rank);
    assert.equal(MICROSOFT_AI_PRIORITY, 2);
    assert.ok(Math.abs(rank(1) / rank(2) - 2) < 0.00001);
    assert.equal(rank(3), rank(2), 'Lookalike hosts and editable titles receive no priority');
    assert.equal(rank(7), rank(2), 'Other website sources receive no priority');
    assert.equal(rank(6), rank(1), 'Articles linked from the Microsoft AI source retain its priority');
    assert.ok(rank(4) < rank(2), 'Freshness still discounts old posts');
    assert.ok(rank(5) < rank(2), 'Low relevance is not overridden');
    assert.equal(classifySourceAuthority('https://microsoft.ai/news/model/', null), 'Microsoft/GitHub Official');
    assert.equal(classifySourceAuthority('https://microsoft.ai.evil.example/model/', null), 'Unknown');
    assert.equal(classifySourceAuthority('https://example.org/article', 'https://microsoft.ai/blog/'), 'Microsoft/GitHub Official');
  } finally { await db.close(); }
});

test('daily roundup uses feedback ranking, bounds fresh articles, escapes excerpts and exposes failures', async () => {
  const db = new PGlite();
  const now = new Date();
  const since = new Date(now.getTime() - 86_400_000);
  await db.exec(`CREATE TABLE content_items (
    id UUID PRIMARY KEY, source TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '', url TEXT, published_at TIMESTAMPTZ NOT NULL,
    workflow_state TEXT DEFAULT 'to-review', relevance_score REAL, metadata JSONB DEFAULT '{}');
    CREATE TABLE discover_interest_weights(kind TEXT,term TEXT,weight REAL);
    INSERT INTO discover_interest_weights VALUES ('source','excluded',0);`);
  const add = async (index: number, title: string, source: string, metadata: Record<string, unknown> = {},
    state = 'to-review', publishedAt = new Date(now.getTime() - 3_600_000), score = 0.8) => {
    await db.query(`INSERT INTO content_items(id,source,title,body,summary,url,published_at,relevance_score,metadata,workflow_state)
      VALUES($1,'discovered-article',$2,$3,'via Feed - discovered today',$4,$5,$6,$7,$8)`,
    [`00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, title,
      '<script>not markup</script>\n![not an image](https://invalid.example/image) ' + 'x'.repeat(400),
      `https://example.com/news/${index}(source)`, publishedAt.toISOString(), score,
      JSON.stringify({ sourceTitle: source, publicationDateKnown: true, ...metadata }), state]);
  };
  const query = mock.method(getDb(), 'query', (sql: string, values?: unknown[]) => db.query(sql, values));
  try {
    await add(1, 'Neutral', 'Neutral');
    await add(2, 'Preferred [article]', 'Preferred');
    await add(3, 'Preferred second', 'Preferred');
    await add(4, 'Independent', 'Independent');
    await add(5, 'Preference evidence', 'Preferred', { feedbackVote: 'up' }, 'archived');
    await add(6, 'Excluded source', 'Excluded', {}, 'to-review', now, 1);
    await add(7, 'Archived article', 'Archive', {}, 'archived', now, 1);
    await add(8, 'Saved article', 'Saved', {}, 'saved', now, 1);
    await add(9, 'Old article', 'Old', {}, 'to-review', since, 1);
    await add(10, 'Future article', 'Future', {}, 'to-review', new Date(now.getTime() + 86_400_000), 1);
    await add(11, 'Unknown date', 'Unknown', { publicationDateKnown: false }, 'to-review', now, 1);
    await add(12, 'Legacy unknown date', 'Legacy', { publicationDateKnown: null }, 'to-review', now, 1);
    const roundup = await buildDiscoverRoundup(getDb(), since, now);
    const articles = roundup.split('\n').filter(line => line.startsWith('- '));
    assert.equal(articles.length, 3);
    assert.match(articles[0]!, /Preferred \\\[article\\\]/, 'Explicit feedback boosts the preferred source');
    assert.match(articles[1]!, /Neutral/);
    assert.match(articles[2]!, /Independent/, 'Source diversity discounts a second story from the same source');
    assert.match(roundup, /\(<https:\/\/example\.com\/news\/2\(source\)>\)/);
    assert.doesNotMatch(roundup, /<script>|!\[not an image\]|x{241}|via Feed/);
    assert.doesNotMatch(roundup, /Excluded source|Archived article|Saved article|Old article|Future article|Unknown date|Legacy unknown date/);
    assert.equal(await buildDiscoverRoundup(getDb(), since, now), roundup, 'Ties have stable ordering');
    await db.exec(`UPDATE content_items SET url='javascript:alert(1)'`);
    const invalidLinks = await buildDiscoverRoundup(getDb(), since, now);
    assert.match(invalidLinks, /source link unavailable/);
    assert.doesNotMatch(invalidLinks, /javascript:/);
    await db.exec(`UPDATE content_items SET workflow_state='archived'`);
    assert.match(await buildDiscoverRoundup(getDb(), since, now), /No newly published articles to review/);
    await db.exec('DROP TABLE content_items');
    await assert.rejects(buildDiscoverRoundup(getDb(), since, now), /content_items/);
  } finally {
    query.mock.restore();
    await db.close();
  }
});

test('saved-source boost uses one-time lookups, preserves self-exclusion and never affects eligibility', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE content_items(id INTEGER PRIMARY KEY, source TEXT, title TEXT, body TEXT,
      workflow_state TEXT, published_at TIMESTAMPTZ, metadata JSONB);
      CREATE TABLE discover_interest_weights(kind TEXT,term TEXT,weight REAL);
      INSERT INTO content_items VALUES
      (1,'discovered-article','One','','saved',NOW(),'{"sourceTitle":"Only"}'),
      (2,'discovered-article','Two','','to-review',NOW(),'{"sourceTitle":"Only"}'),
      (3,'discovered-article','Three','','saved',NOW(),'{"sourceTitle":"Pair"}'),
      (4,'discovered-article','Four','','saved',NOW(),'{"sourceTitle":"Pair"}'),
      (5,'discovered-article','Five','','saved',NOW()-INTERVAL '100 days','{"sourceTitle":"Only"}'),
      (6,'discovered-article','Six','','to-review',NOW(),'{}'),
      (7,'discovered-article','Seven','','saved',NOW()-INTERVAL '100 days','{"sourceTitle":"Old"}'),
      (8,'discovered-article','Eight','','to-review',NOW(),'{"sourceTitle":"Old"}');`);
    const interests = interestSql('ci');
    assert.doesNotMatch(interests.eligible, /FROM content_items|workflow_state|published_at/,
      'Counting eligible articles must not scan saved articles');
    const result = await db.query<{ id: number; actual: number; legacy: number }>(`
      SELECT ci.id, ${interests.saved} AS actual,
      CASE WHEN EXISTS(SELECT 1 FROM content_items saved WHERE saved.source='discovered-article'
        AND saved.workflow_state='saved' AND saved.id<>ci.id
        AND saved.metadata->>'sourceTitle'=ci.metadata->>'sourceTitle'
        AND saved.published_at>NOW()-INTERVAL '90 days') THEN 1.1 ELSE 1 END AS legacy
      FROM content_items ci ORDER BY ci.id`);
    assert.deepEqual(result.rows.map(row => Number(row.actual)), [1, 1.1, 1.1, 1.1, 1.1, 1, 1, 1]);
    for (const row of result.rows) assert.equal(row.actual, row.legacy, `Preserve boost for article ${row.id}`);
    const plan = await db.query<{ 'QUERY PLAN': string }>(`EXPLAIN (VERBOSE) SELECT ${interests.saved} FROM content_items ci`);
    assert.ok(plan.rows.some(row => row['QUERY PLAN'].includes('hashed SubPlan')),
      'PostgreSQL should hash the one-time saved-source sets');
  } finally { await db.close(); }
});

test('learned source factor rewards kept sources, penalises only down-voted ones, neutral otherwise', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE content_items(id INTEGER PRIMARY KEY, source TEXT, workflow_state TEXT, published_at TIMESTAMPTZ, metadata JSONB);
      INSERT INTO content_items VALUES
      (1,'discovered-article','saved',NOW(),'{"sourceTitle":"Good"}'),
      (2,'discovered-article','to-review',NOW(),'{"sourceTitle":"Good","feedbackVote":"up"}'),
      (3,'discovered-article','archived',NOW(),'{"sourceTitle":"Bad","feedbackVote":"down"}'),
      (4,'discovered-article','archived',NOW(),'{"sourceTitle":"Bad"}'),
      (5,'discovered-article','archived',NOW()-INTERVAL '200 days','{"sourceTitle":"Stale","feedbackVote":"down"}'),
      (6,'discovered-article','to-review',NOW(),'{"sourceTitle":"Stale"}'),
      (7,'discovered-article','to-review',NOW(),'{}'),
      (8,'discovered-article','archived',NOW(),'{"sourceTitle":"Dismissed"}');`);
    const rows = (await db.query<{ id: number; f: string }>(`SELECT id, ${learnedSourceSql('ci')} AS f FROM content_items ci ORDER BY id`)).rows;
    const f = (id: number): number => Number(rows.find(r => r.id === id)?.f);
    assert.equal(f(1), 1.13, 'Good: 3 positive, 0 negative');
    assert.equal(f(3), 0.94, 'Bad: only the thumbs down counts; the plain archive is neutral');
    assert.equal(f(6), 1, 'History older than 180 days is ignored');
    assert.equal(f(7), 1, 'No source title stays neutral');
    assert.equal(f(8), 1, 'Dismissing or archiving never lowers a source');
    assert.ok(interestSql('ci').factor.includes(learnedSourceSql('ci')), 'Learned factor feeds the ranking');
    assert.ok(!interestSql('ci').eligible.includes('feedbackVote'), 'Feedback never hides articles from eligibility');
  } finally { await db.close(); }
});

test('editorial brief prioritises Microsoft publishing relevance without blanket vendor scores', async () => {
  const prompt = await buildRelevanceSystemPrompt([], operationsGuidanceDb);
  assert.match(prompt, /Microsoft first, not Microsoft only/);
  assert.match(prompt, /AWS, Google Cloud\/GCP, Cloudflare or OpenAI/);
  assert.match(prompt, /Competitor and wider ecosystem stories can still outrank Microsoft stories/);
  assert.match(prompt, /Do not award automatic high scores, minimum scores/);
  assert.match(prompt, /No Microsoft connection = 0/);
  assert.doesNotMatch(prompt, /the VENDOR does not matter|This vendor-neutral rule/);
  assert.match(prompt, /Apply this equally to articles and videos, including GitHub/);
  assert.match(prompt, /Give them audienceFit 3/);
  assert.ok(SOURCE_AUTHORITY_WEIGHTS['Microsoft/GitHub Official'] > SOURCE_AUTHORITY_WEIGHTS['Vendor Official']);
  assert.ok(SOURCE_AUTHORITY_WEIGHTS['Microsoft/GitHub Official'] <= 1.1 * SOURCE_AUTHORITY_WEIGHTS['Vendor Official'],
    'Microsoft preference is modest, not a blanket dominance multiplier');
  assert.equal(classifySourceAuthority('https://github.blog/news-insights/test', null), 'Microsoft/GitHub Official');
  assert.equal(classifySourceAuthority('https://www.microsoft.com/en-us/research/blog/test', null), 'Microsoft/GitHub Official');
  const feed = 'https://www.youtube.com/feeds/videos.xml?channel_id=UC0m-80FnNY2Qb7obvTL_2fA';
  assert.equal(classifySourceAuthority('https://www.youtube.com/watch?v=example', feed), 'Microsoft/GitHub Official');
  assert.equal(classifySourceAuthority(null, feed.replace('www.youtube.com', 'youtube.com.example.com')), 'Unknown');
});

test('podcast fit requires Microsoft evidence, including stored and legacy recommendations', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE content_items (id INTEGER PRIMARY KEY, title TEXT, url TEXT, body TEXT,
      metadata JSONB, relevance_explanation TEXT);`);
    const cases = [
      { title: 'OpenAI assistant burns tokens', url: 'https://example.com/openai', body: 'An enterprise AI debate.', expected: 0 },
      { title: 'Microsoft changes Copilot licensing', url: 'https://example.com/news', body: 'Enterprise cost implications.', expected: 3 },
      { title: 'AI competition inquiry', url: 'https://example.com/news', body: 'The inquiry concerns Microsoft licensing.', expected: 3 },
      { title: 'Enterprise AI governance', url: 'https://www.microsoft.com/blog/governance', body: 'Enterprise AI adoption.', expected: 3 },
      { title: 'Generic AI debate', url: 'https://microsoft.com.example.com/news?ref=azure.com', body: 'General industry news.', expected: 0 },
    ];
    for (const [index, item] of cases.entries()) {
      assert.equal(isMicrosoftRelevant({ title: item.title, url: item.url, text: item.body }), item.expected > 0);
      for (const stored of [false, true]) {
        await db.query(`INSERT INTO content_items VALUES ($1,$2,$3,$4,$5,'Scored')`,
          [index * 2 + Number(stored), item.title, item.url, item.body,
            JSON.stringify({ platform: 'Podcast Topic', compositeScore: 7,
              ...(stored ? { formatFit: { podcast: 3 } } : {}) })]);
      }
    }
    const fit = formatFitSql('ci', 'podcast');
    const result = await db.query<{ id: number; fit: number }>(`SELECT id, ${fit} AS fit FROM content_items ci ORDER BY id`);
    assert.deepEqual(result.rows.map(r => r.fit), cases.flatMap(c => [c.expected, c.expected]));
    const filtered = await db.query<{ id: number }>(`SELECT id FROM content_items ci WHERE ${fit} >= 1 ORDER BY ${fit} DESC, id`);
    assert.deepEqual(filtered.rows.map(r => r.id), [2, 3, 4, 5, 6, 7]);
    const formats = await db.query<Record<string, number>>(`SELECT ${
      CONTENT_FORMATS.map(f => `${formatFitSql('ci', f)} AS "fit_${f}"`).join(', ')
    } FROM content_items ci WHERE id = 2`);
    for (const format of CONTENT_FORMATS) assert.ok(Number.isFinite(formats.rows[0]?.[`fit_${format}`]));
  } finally { await db.close(); }
});

test('Discovery sorts are stable across filtered pages, factors explain the SQL rank, and For you covers seven days', async () => {
  const db = new PGlite();
  const id = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  await db.exec(`CREATE TABLE content_items (
    id UUID PRIMARY KEY, source TEXT, source_id TEXT, title TEXT, url TEXT, body TEXT,
    published_at TIMESTAMPTZ NOT NULL, indexed_at TIMESTAMPTZ DEFAULT NOW(), metadata JSONB DEFAULT '{}',
    workflow_state TEXT DEFAULT 'to-review', relevance_score REAL, relevance_explanation TEXT);
    CREATE TABLE discover_item_tags (discover_item_id UUID, tag_id UUID);`);
  await db.exec(publishingAvailabilitySchema);
  await db.exec(await readFile(new URL('../src/db/migrations/087_discover_parking.sql', import.meta.url), 'utf8'));
  await db.exec(`CREATE TABLE discover_interest_weights(kind TEXT,term TEXT,weight REAL);`);
  for (let index = 0; index < 107; index++) {
    await db.query(`INSERT INTO content_items (id,source,source_id,title,body,published_at,relevance_score,metadata)
      VALUES ($1,'discovered-article',$2,$3,'Article body',date_trunc('hour',NOW()) - $4::integer * INTERVAL '1 day',$5,$6)`,
    [id(index), String(index), index === 104 ? '50%_literal' : index === 105 ? '50XXliteral' : `Article ${index}`,
      index === 1 ? 6 : index === 2 ? -1 : 0, index === 0 ? 0.9 : index === 1 ? 0.99 : index === 106 ? null : 0.5,
      JSON.stringify({ sourceTitle: index === 106 ? 'Other' : 'Fixture', ...(index === 0 ? {
        sourceAuthorityTier: 'Microsoft/GitHub Official', articleType: 'Security Disclosure', projectBoost: 0.5,
      } : {}) })]);
  }
  await db.query(`INSERT INTO content_items (id,source,source_id,title,body,published_at,relevance_score,metadata)
    VALUES ($1,'discovered-article','107','Outside the window','Article body',date_trunc('hour',NOW()) - INTERVAL '8 days',0.95,$2)`,
  [id(107), JSON.stringify({ sourceTitle: 'Fixture' })]);
  const query = mock.method(getDb(), 'query', (sql: string, values?: unknown[]) => db.query(sql, values));
  const app = express();
  app.use(express.json());
  app.use('/api/discover', discoverRouter);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/discover`;
  const read = async (params: string) => {
    const response = await fetch(`${base}?${params}`);
    assert.equal(response.status, 200);
    const result = await response.json() as { success: boolean; data: { items: DiscoverItem[]; total: number } };
    assert.equal(result.success, true);
    return result.data;
  };
  try {
    for (const sort of ['weighted', 'editorial', 'latest']) {
      const first = await read(`sort=${sort}&pageSize=50&source=Fixture`);
      const second = await read(`sort=${sort}&pageSize=50&page=2&source=Fixture`);
      const third = await read(`sort=${sort}&pageSize=50&page=3&source=Fixture`);
      const all = [...first.items, ...second.items, ...third.items];
      assert.equal(first.total, 106);
      assert.equal(all.length, 106);
      assert.equal(new Set(all.map(item => item.id)).size, 106);
      assert.ok(!all.some(item => item.id === id(107)), 'For you lists only articles published in the last seven days');
      assert.deepEqual((await read(`sort=${sort}&pageSize=50&source=Fixture`)).items.map(item => item.id), first.items.map(item => item.id));
      assert.equal(first.items[0]?.id, id(sort === 'editorial' ? 1 : sort === 'latest' ? 2 : 0));
      for (const item of all) {
        const f = item.rankFactors;
        const recomputed = (f.editorial ?? 0) * (f.recency ?? 0) * f.authority * f.articleType * f.project;
        assert.ok(Math.abs(Number(item.rankScore) * 100 - recomputed * 100) < 0.0001,
          `SQL factors agree well within the displayed 0.1-point rounding for ${item.id}: ${JSON.stringify({ rank: item.rankScore, recomputed, factors: f })}`);
        assert.ok(Number.isFinite(Date.parse(f.computedAt)));
      }
      const ties = all.filter(item => ![id(0), id(1), id(2)].includes(item.id));
      assert.deepEqual(ties.map(item => item.id), [...ties.map(item => item.id)].sort());
    }
    assert.ok(Number((await read('')).items[0]!.rankScore) > 1, 'Boosted ranks are not clamped');
    assert.equal((await read(`id=${id(107)}`)).items[0]?.id, id(107), 'A direct link still opens an article outside the For you window');
    assert.equal((await read('title=50%25_literal')).items[0]?.id, id(104), 'Title wildcards are literal');
    assert.equal((await read('title=50%25_literal')).total, 1);
    assert.equal((await read('title=%27%20OR%201%3D1%20--')).total, 0);
    assert.equal((await read('state=saved')).total, 0);
    for (const params of ['sort=constructor', 'sort=invalid', 'sort=latest&sort=editorial', 'state=all', 'state=a&state=b',
      'source=a&source=b', 'title=a&title=b', 'page=NaN', 'page=9007199254740991', 'pageSize=0',
      `title=${'a'.repeat(257)}`]) {
      const response = await fetch(`${base}?${params}`);
      assert.ok(response.status >= 400 && response.status < 500, params);
      assert.equal((await response.json() as { success: boolean }).success, false);
    }
    const removed = await fetch(`${base}/${id(0)}/feedback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(removed.status, 404, 'Discovery feedback endpoint was removed');

    await db.query("INSERT INTO publishing_sources VALUES ($1,$2)", [id(0), id(500)]);
    await db.query("INSERT INTO publishing_drafts VALUES ($1,'linkedin','approved')", [id(500)]);
    let updated = await read('title=Article%200');
    assert.deepEqual(updated.items[0]?.availableDestinations, ['blog', 'bluesky']);
    await db.query("UPDATE content_items SET workflow_state='published' WHERE id=$1", [id(0)]);
    updated = await read('title=Article%200');
    assert.equal(updated.items[0]?.workflowState, 'published', 'Published remains in For You while other destinations are available');
    await db.query("INSERT INTO publishing_drafts VALUES ($1,'blog','approved'), ($1,'bluesky','approved')", [id(500)]);
    assert.equal((await read('title=Article%200')).total, 0, 'For You excludes articles with no available destination');
    assert.equal((await read('state=published&title=Article%200')).total, 1, 'Publishing history remains accessible');

    await db.exec('DELETE FROM publishing_drafts; DELETE FROM publishing_sources; DELETE FROM content_items');
    for (let index = 0; index < 70; index++) {
      const microsoft = index < 60;
      await db.query(`INSERT INTO content_items(id,source,source_id,title,body,published_at,relevance_score,metadata)
        VALUES($1,'discovered-article',$2,$2,'Enterprise news',date_trunc('hour',NOW()),$3,$4)`,
      [id(index), `Balanced ${index}`, microsoft ? 0.8 : index === 69 ? 0.05 : 0.75,
        JSON.stringify({ sourceTitle: microsoft ? `Microsoft feed ${index % 4}` : `Independent ${index}`,
          sourceAuthorityTier: microsoft ? 'Microsoft/GitHub Official' : 'Community' })]);
    }
    const balanced = await read('pageSize=25');
    const nextPage = await read('pageSize=25&page=2');
    assert.equal(balanced.total, 70, 'Balancing hides no eligible articles');
    assert.ok(balanced.items.slice(0, 5).some(item => item.sourceAuthorityTier === 'Community'),
      'An equally useful independent story appears among the first five despite sixty Microsoft stories');
    assert.ok(new Set(balanced.items.map(item => item.sourceTitle)).size >= 4, 'First page includes multiple publishers');
    assert.ok(!balanced.items.some(item => item.id === id(69)), 'Diversity does not promote a poor story merely to fill a slot');
    assert.equal(new Set([...balanced.items, ...nextPage.items].map(item => item.id)).size, 50, 'Balancing happens before pagination without duplicates');
    assert.deepEqual((await read('pageSize=25')).items.map(item => item.id), balanced.items.map(item => item.id));
    for (const item of balanced.items) {
      const f = item.rankFactors;
      const expected = (f.editorial ?? 0) * (f.recency ?? 0) * f.authority * f.articleType * f.project * f.interests * f.diversity;
      assert.ok(Math.abs(Number(item.rankScore) - expected) < 0.0001, 'Rank explanation includes the diversity factor');
    }
    assert.ok((await read('sort=latest')).items.every(item => item.rankFactors.diversity === 1), 'Latest remains chronological');
    assert.ok((await read('source=Microsoft%20feed%200')).items.every(item => item.rankFactors.diversity === 1), 'Explicit source filters remain score ordered');
  } finally {
    query.mock.restore();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await db.close();
  }
});

test('Microsoft product-group blogs are official sources; Tech Community forum threads stay Community', async () => {
  const { classifySourceAuthority, classifySourceByUrl } = await import('../src/integrations/cms/articleScoringPrompt.js');
  const foundry = 'https://techcommunity.microsoft.com/t5/microsoft-foundry-blog/introducing-microsoft-decision-1-in-microsoft-foundry-for/ba-p/4562742';
  const studio = 'https://www.microsoft.com/en-us/copilot/blog/copilot-studio/build-where-you-want-run-with-confidence-now-microsoft-hosts-and-manages-the-code-created-by-copilot/';
  const forum = 'https://techcommunity.microsoft.com/t5/microsoft-365-copilot/how-do-i-reset-copilot/m-p/4562000';
  assert.equal(classifySourceAuthority(foundry, null), 'Microsoft/GitHub Official');
  assert.equal(classifySourceByUrl(foundry, 'Microsoft Foundry Blog'), 'Formal');
  assert.equal(classifySourceAuthority(studio, null), 'Microsoft/GitHub Official');
  assert.equal(classifySourceAuthority('https://github.blog/changelog/2026-10-07-local-sandboxing-for-github-copilot-now-generally-available', null), 'Microsoft/GitHub Official');
  assert.equal(classifySourceAuthority(forum, null), 'Community');
  assert.equal(classifySourceByUrl(forum, 'Tech Community'), 'Community');
});
