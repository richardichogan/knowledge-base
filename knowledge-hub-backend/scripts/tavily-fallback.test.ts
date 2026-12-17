import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDb } from '../src/db/db.js';
import { callTavilyMcpTool, getTavilyMcpTools } from '../src/ai/tavilyMcpClient.js';
import { readMcpEndpoint, saveMcpEndpoint } from '../src/services/mcpEndpoints.js';

test('Tavily uses the second account for quota failures, not empty results or invalid requests', async t => {
  const keys = ['TAVILY_API_KEY', 'TAVILY_BACKUP_API_KEY', 'BRAVE_SEARCH_API_KEY'] as const;
  const previous = keys.map(key => process.env[key]);
  process.env.TAVILY_API_KEY = 'test-primary';
  process.env.TAVILY_BACKUP_API_KEY = 'test-secondary';
  delete process.env.BRAVE_SEARCH_API_KEY;
  t.after(() => {
    keys.forEach((key, index) => {
      const value = previous[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });
  let calls = 0;
  let first = { error: 'Search failed', status: 432 };
  let empty = false;
  t.mock.method(getDb(), 'query', async () => ({ rows: [] }));
  t.mock.method(Client.prototype, 'connect', async () => {});
  t.mock.method(Client.prototype, 'close', async () => {});
  t.mock.method(Client.prototype, 'callTool', async () => {
    calls++;
    return { content: [{ type: 'text', text: JSON.stringify(
      empty ? { results: [] } : calls === 1 ? first : { results: [{ title: 'Found', url: 'https://example.com' }] },
    ) }] };
  });
  const response = await callTavilyMcpTool('tavily_search', { query: 'Public topic' });
  assert.equal(calls, 2);
  assert.match(JSON.stringify(response), /Found/);
  calls = 0;
  empty = true;
  await callTavilyMcpTool('tavily_search', { query: 'No matches' });
  assert.equal(calls, 1);
  calls = 0;
  empty = false;
  first = { error: 'Invalid query', status: 400 };
  const invalid = await callTavilyMcpTool('tavily_search', { query: '' });
  assert.equal(calls, 1);
  assert.ok(invalid && typeof invalid === 'object' && 'error' in invalid);
});

test('Tavily endpoint storage failure does not prevent other chat tools from loading', async t => {
  const previous = process.env.TAVILY_API_KEY;
  const previousBrave = process.env.BRAVE_SEARCH_API_KEY;
  process.env.TAVILY_API_KEY = 'test-primary';
  delete process.env.BRAVE_SEARCH_API_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = previous;
    if (previousBrave === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
    else process.env.BRAVE_SEARCH_API_KEY = previousBrave;
  });
  t.mock.method(getDb(), 'query', async () => { throw new Error('Database unavailable'); });
  assert.deepEqual(await getTavilyMcpTools(), []);
  assert.deepEqual(await callTavilyMcpTool('tavily_search', { query: 'Public topic' }),
    { error: 'Tavily endpoint configuration is unavailable.' });
});

test('MCP endpoints persist only official HTTPS hosts without credentials', async t => {
  const saved = new Map<string, string>();
  const db = getDb();
  t.mock.method(db, 'query', async (sql: string, values: string[]) => {
    if (sql.startsWith('UPDATE') || sql.startsWith('INSERT')) {
      const current = saved.get(values[0]!);
      if ((sql.startsWith('UPDATE') && current !== values[2])
        || (sql.startsWith('INSERT') && current !== undefined && current !== values[2])) return { rows: [] };
      saved.set(values[0]!, values[1]!);
    }
    const value = saved.get(values[0]!);
    return { rows: value === undefined ? [] : [{ last_cursor: value }] };
  });
  const learn = 'https://learn.microsoft.com/api/mcp?maxTokenBudget=3000';
  const defaultLearn = 'https://learn.microsoft.com/api/mcp';
  assert.equal(await saveMcpEndpoint(db, 'learn-mcp', learn, defaultLearn), learn);
  assert.equal(await readMcpEndpoint(db, 'learn-mcp'), learn);
  await assert.rejects(saveMcpEndpoint(db, 'learn-mcp', defaultLearn, defaultLearn), /endpoint changed/i);
  for (const endpoint of [
    'https://learn.microsoft.com.example.com/api/mcp',
    'https://user:password@learn.microsoft.com/api/mcp',
    'https://learn.microsoft.com/api/mcp?maxTokenBudget=0',
    'https://learn.microsoft.com/api/mcp?maxTokenBudget=1&maxTokenBudget=2',
  ]) await assert.rejects(saveMcpEndpoint(db, 'learn-mcp', endpoint, learn));
  await assert.rejects(saveMcpEndpoint(db, 'tavily', 'https://mcp.tavily.com/mcp?key=secret', 'https://mcp.tavily.com/mcp/'));
  assert.equal(await readMcpEndpoint(db, 'learn-mcp'), learn);
});

test('MCP endpoint reads and writes apply in order when requests overlap', async t => {
  const db = getDb();
  const oldEndpoint = 'https://learn.microsoft.com/api/mcp?maxTokenBudget=1000';
  const newEndpoint = 'https://learn.microsoft.com/api/mcp?maxTokenBudget=3000';
  let stored = oldEndpoint;
  let releaseFirstRead!: () => void;
  const firstReadReleased = new Promise<void>(resolve => { releaseFirstRead = resolve; });
  let reads = 0;
  const applied: string[] = [];
  t.mock.method(db, 'query', async (sql: string, values: string[]) => {
    if (sql.startsWith('INSERT')) {
      stored = values[1]!;
      return { rows: [{ last_cursor: stored }] };
    }
    if (sql.startsWith('UPDATE')) {
      if (stored !== values[2]) return { rows: [] };
      stored = values[1]!;
      return { rows: [{ last_cursor: stored }] };
    }
    if (++reads === 1) await firstReadReleased;
    return { rows: [{ last_cursor: stored }] };
  });
  const first = readMcpEndpoint(db, 'learn-mcp', endpoint => applied.push(endpoint));
  const save = saveMcpEndpoint(db, 'learn-mcp', newEndpoint, oldEndpoint);
  const second = readMcpEndpoint(db, 'learn-mcp', endpoint => applied.push(endpoint));
  releaseFirstRead();
  assert.deepEqual(await Promise.all([first, save, second]), [oldEndpoint, newEndpoint, newEndpoint]);
  assert.deepEqual(applied, [oldEndpoint, newEndpoint]);
});
