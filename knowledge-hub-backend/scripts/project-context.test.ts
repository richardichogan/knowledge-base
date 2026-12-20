import 'dotenv/config';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Pool } from 'pg';
import { loadCurrentProjectContext, formatCurrentProjectContext, loadProjectGenerationContext, lockProjectGenerationContext, type CurrentProjectContext } from '../src/ai/projectContext.js';
import { buildAiContext, assembleMessages } from '../src/ai/contextBuilder.js';
import { chatCoreGuidance } from './fixtures/chatCoreGuidance.js';
import { executeToolCall } from '../src/ai/chatTools.js';
import { describeToolActivity } from '../src/ai/turnActivity.js';
import { retrieveRagItems } from '../src/ai/ragRetriever.js';

const output = 'A full output description with acceptance criteria. '.repeat(70);
const project: CurrentProjectContext = {
  id: 'imagine', name: 'IMAGINE', description: 'Updated description',
  goal: 'Updated goal', role: 'Lead architect', ownership: 'Joint Contoso/Microsoft',
  lifecycleState: 'active', startDate: '2026-10-01', targetEndDate: '2026-12-31',
  importance: 'critical', priority: 'high', category: 'work', projectType: 'project',
  expectedOutputs: [output, 'Second output'], links: [{ label: 'Reference', url: 'https://example.com' }],
  gitlabPaths: ['team/imagine'], githubRepos: ['team/imagine'],
  hasIcaDocumentCollection: true, icaDocumentCollectionName: 'IMAGINE documents', icaDocumentCollectionId: 'collection-1',
  client: null, partners: [], offeringLink: null, linkedProjects: [],
};

test('actual per-turn context contains all saved project metadata and reflects edits in the same session', async () => {
  const db = new Pool();
  let saved = project;
  const sqls: string[] = [];
  mock.method(db, 'query', async (sql: string, values?: unknown[]) => {
    sqls.push(sql);
    if (sql.includes('SELECT project_id FROM ai_chat_sessions')) return { rows: [{ project_id: project.id }] };
    if (sql.includes('FROM projects WHERE id')) {
      assert.deepEqual(values, [project.id]);
      return { rows: [saved] };
    }
    if (sql.includes("kind = 'profile'")) return { rows: [{ content: 'User profile', status: 'active' }] };
    return { rows: [] };
  });
  const first = await buildAiContext(db, 'hello', [], 'same-session', 'general', undefined, chatCoreGuidance());
  for (const value of [project.goal, project.role, project.ownership, project.startDate!, project.targetEndDate!, output,
    project.lifecycleState, project.importance, project.icaDocumentCollectionName, project.githubRepos[0]!]) {
    assert.ok(first.projectContext.includes(value), value);
  }
  assert.deepEqual(first.projectReferences, project.links);
  assert.match(first.projectContext, /focus, not a knowledge boundary/);
  assert.match(first.projectContext, /ANY workstream without asking permission/);
  assert.ok(!first.projectContext.includes('hard restriction'));
  const prompt = await assembleMessages(first, [], 'What are the expected outputs?', 'general', undefined, '', chatCoreGuidance());
  assert.equal(prompt[0]?.role, 'system');
  assert.ok(prompt[0]?.content.includes(output));
  assert.ok(prompt[0]?.content.includes(project.goal));
  saved = { ...project, goal: 'Changed again after first turn', expectedOutputs: ['New output after project save'] };
  const next = await buildAiContext(db, 'hello', [], 'same-session', 'general');
  assert.ok(next.projectContext.includes(saved.goal));
  assert.ok(next.projectContext.includes(saved.expectedOutputs[0]!));
  assert.ok(!next.projectContext.includes(output));
  assert.equal(sqls.filter((sql) => sql.includes('FROM projects WHERE id')).length, 2);
  assert.ok(sqls.some((sql) => sql.includes("to_char(start_date, 'YYYY-MM-DD')")));
});

test('unassigned chat can discover saved project IDs and look up full current metadata', async () => {
  const db = new Pool();
  mock.method(db, 'query', async (sql: string) => {
    if (sql.includes('ORDER BY p.name')) return { rows: [{ id: project.id, name: project.name }] };
    if (sql.includes('FROM projects WHERE id')) return { rows: [project] };
    if (sql.includes("kind = 'profile'")) return { rows: [{ content: 'User profile', status: 'active' }] };
    return { rows: [] };
  });
  const context = await buildAiContext(db, 'hello', [], 'unassigned', 'general', undefined, chatCoreGuidance());
  assert.ok(context.projectContext.includes('IMAGINE (id: imagine)'));
  assert.ok(context.projectContext.includes('get_project_details'));
  const result = await executeToolCall(db, 'get_project_details', '{"projectId":"imagine"}');
  assert.deepEqual(result, {
    project, note: 'Current saved Workstreams record, read now. Takes precedence over older chat history and memories.',
  });
});

test('project lookup honours another requested project and defaults only when omitted', async () => {
  const db = new Pool();
  const requested: unknown[] = [];
  mock.method(db, 'query', async (_sql: string, values: unknown[]) => {
    requested.push(values[0]);
    return { rows: [] };
  });
  assert.deepEqual(await executeToolCall(db, 'get_project_details', '{"projectId":"other"}', project.id), {
    error: 'Workstream "other" was not found.',
  });
  assert.deepEqual(await executeToolCall(db, 'get_project_details', '{}', project.id), {
    error: 'Workstream "imagine" was not found.',
  });
  assert.deepEqual(requested, ['other', 'imagine']);
  assert.deepEqual(await executeToolCall(db, 'get_project_details', '{}'), {
    error: 'Provide a saved workstream ID from the workstreams catalog.',
  });
  assert.equal(describeToolActivity('get_project_details', '{}'), 'Reading current workstream details');
});

test('assigned client can discover the saved catalog and search knowledge, Library and auto-RAG across projects', async () => {
  const db = new Pool();
  const reads: Array<{ sql: string; values: unknown[] }> = [];
  mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
    reads.push({ sql, values });
    if (sql.includes('SELECT project_id FROM ai_chat_sessions')) return { rows: [{ project_id: project.id }] };
    if (sql.includes('FROM projects WHERE id')) return { rows: [project] };
    if (sql.includes('ORDER BY p.name')) return { rows: [{ id: 'azure', name: 'Azure' }] };
    if (sql.includes("kind = 'profile'")) return { rows: [{ content: 'User profile', status: 'active' }] };
    return { rows: [], rowCount: 1 };
  });
  const context = await buildAiContext(db, 'hello', [], 'client-session', 'general');
  assert.match(context.projectContext, /Azure \(id: azure\)/);
  for (const tool of ['search_knowledge_base', 'search_library']) {
    reads.length = 0;
    await executeToolCall(db, tool, '{"query":"Azure Copilot architecture"}', 'fabrikam');
    const contentReads = reads.filter(r => r.sql.includes('FROM content_items'));
    assert.ok(contentReads.length > 0);
    assert.ok(contentReads.every(r => !r.values.includes('fabrikam')));
    reads.length = 0;
    await executeToolCall(db, tool, '{"query":"architecture","projectId":"imagine"}', 'fabrikam');
    assert.ok(reads.some(r => r.values.includes('imagine')));
    assert.ok(reads.every(r => !r.values.includes('fabrikam')));
  }
  reads.length = 0;
  await retrieveRagItems(db, 'Azure Copilot architecture', 'fabrikam');
  assert.ok(reads.some(r => r.sql.includes('FROM content_items')));
  assert.ok(reads.every(r => !r.values.includes('fabrikam')));
  reads.length = 0;
  await executeToolCall(db, 'list_tasks', '{}', 'fabrikam');
  assert.ok(reads.some(r => r.values.includes('fabrikam')));
  reads.length = 0;
  await executeToolCall(db, 'list_tasks', '{"projectId":""}', 'fabrikam');
  assert.ok(reads.every(r => !r.values.includes('fabrikam')));
});

test('legacy JSON arrays normalize without hiding database failures or truncating outputs', async () => {
  const db = new Pool();
  mock.method(db, 'query', async () => ({ rows: [{ ...project, links: {}, expectedOutputs: {} }] }));
  const result = await loadCurrentProjectContext(db, project.id);
  assert.ok(result);
  assert.deepEqual(result.links, []);
  assert.deepEqual(result.expectedOutputs, []);
  assert.ok(formatCurrentProjectContext(project).includes(output));
  mock.method(db, 'query', async () => { throw new Error('database unavailable'); });
  await assert.rejects(loadCurrentProjectContext(db, project.id), /database unavailable/);
});

test('generation uses the same current workstream background and detects edits without blending projects', async () => {
  const db = new Pool();
  let saved = { ...project, description: 'Digital workforce platform', links: [{ label: 'Platform source', url: 'https://github.com/team/imagine' }] };
  const blog = { ...project, id: 'microsoft-cloud-blog', name: 'Microsoft Cloud Blog', description: 'Independent publishing website',
    githubRepos: ['team/blog'], gitlabPaths: [], links: [{ label: 'Website', url: 'https://themicrosoftcloudblog.com' }] };
  const queries: string[] = [];
  mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
    queries.push(sql);
    return { rows: values[0] === saved.id ? [saved] : values[0] === blog.id ? [blog] : [] };
  });
  const imagine = await loadProjectGenerationContext(db, project.id);
  assert.equal(imagine, formatCurrentProjectContext((await loadCurrentProjectContext(db, project.id))!));
  assert.ok(imagine.includes(saved.description));
  assert.ok(imagine.includes(saved.links[0]!.url));
  assert.ok(!imagine.includes('themicrosoftcloudblog.com'));
  const blogging = await loadProjectGenerationContext(db, blog.id);
  assert.ok(blogging.includes(blog.description));
  assert.ok(blogging.includes(blog.links[0]!.url));
  assert.ok(!blogging.includes(saved.links[0]!.url));
  await lockProjectGenerationContext(db, project.id, imagine);
  assert.ok(queries.some(sql => sql.includes('FOR SHARE')));
  saved = { ...saved, description: 'Changed platform constraints' };
  await assert.rejects(lockProjectGenerationContext(db, project.id, imagine), /workstream context changed/);
  assert.ok((await loadProjectGenerationContext(db, project.id)).includes(saved.description));
});

test('generation preserves unassigned scope and reports missing records and source-read failures explicitly', async () => {
  const db = new Pool();
  const query = mock.method(db, 'query', async () => ({ rows: [] }));
  assert.equal(await loadProjectGenerationContext(db, null), '');
  await lockProjectGenerationContext(db, null, '');
  assert.equal(query.mock.callCount(), 0);
  await assert.rejects(loadProjectGenerationContext(db, 'missing'), /Workstream/);
  mock.method(db, 'query', async () => { throw new Error('workstream source unavailable'); });
  await assert.rejects(loadProjectGenerationContext(db, project.id), /workstream source unavailable/);
});
