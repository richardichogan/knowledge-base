import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { validateImagineDemoBrief } from '../src/ai/imagineDemoBriefSkill.js';
import { parseSkillConfig, skillTemplate } from '../src/ai/skillConfig.js';
import { imagineContract, imagineSkill, imagineTemplate as IMAGINE_DEMO_BRIEF_TEMPLATE, seedSkillFixture } from './skill-test-fixture.js';
import { imagineDemoBriefPrompt, imagineDemoBriefFilename } from '../../knowledge-hub-web/src/notes/imagineDemoBrief.ts';

validateImagineDemoBrief(IMAGINE_DEMO_BRIEF_TEMPLATE, imagineContract);
validateImagineDemoBrief(IMAGINE_DEMO_BRIEF_TEMPLATE.replace(/ \| /g, '|'), imagineContract);
assert.equal((IMAGINE_DEMO_BRIEF_TEMPLATE.match(/^## \d\./gm) ?? []).length, 9);
assert.ok(IMAGINE_DEMO_BRIEF_TEMPLATE.endsWith(imagineContract.buildInstruction));
for (const section of [1, 5, 9]) {
  assert.throws(() => validateImagineDemoBrief(IMAGINE_DEMO_BRIEF_TEMPLATE.replace(`## ${section}.`, '## Omitted.'), imagineContract), /requires section/);
}
for (const required of ['| Requestor |', '| Retry, duplicate action or restart |']) {
  assert.throws(() => validateImagineDemoBrief(IMAGINE_DEMO_BRIEF_TEMPLATE.replace(required, '| Other |'), imagineContract), /missing required table/);
}
assert.throws(() => validateImagineDemoBrief(IMAGINE_DEMO_BRIEF_TEMPLATE.replace('do not stop at a harness or plan.', 'start building now.'), imagineContract), /configured Build instruction/);
validateImagineDemoBrief('# Ordinary demo spec\n\nNot an IMAGINE brief', imagineContract);
const source = '# Example use case\n\n' + 'Full source '.repeat(3_000) + '\n\nFinal unsaved business decision.';
const prompt = imagineDemoBriefPrompt('Example', source);
assert.ok(prompt.includes(source));
assert.ok(prompt.includes('Final unsaved business decision.'));
assert.ok(prompt.includes('Do not edit the source note'));
assert.ok(!imagineSkill.personaDefault);
assert.match(imagineSkill.instructions, /Merely discussing the brief or its format does not activate creation/);
assert.throws(() => parseSkillConfig(JSON.stringify({ ...imagineSkill, contract: { ...imagineContract,
  headings: ['Different heading', ...imagineContract.headings.slice(1)] } })), /required section 1/);
assert.throws(() => parseSkillConfig(JSON.stringify({ ...imagineSkill, contract: { ...imagineContract,
  buildInstruction: 'Different instruction' } })), /must match/);
const customInstruction = 'Follow this configured instruction.';
const customContract = { ...imagineContract, buildInstruction: customInstruction,
  template: IMAGINE_DEMO_BRIEF_TEMPLATE.replace(imagineContract.buildInstruction, customInstruction) };
const configured = parseSkillConfig(JSON.stringify({ ...imagineSkill, contract: customContract }));
validateImagineDemoBrief(skillTemplate(configured.contract!), configured.contract!);
assert.equal(imagineDemoBriefFilename('# IMAGINE demo brief: Claims & Recovery / MVP'), 'claims-recovery-mvp.md');
assert.equal(imagineDemoBriefFilename('# IMAGINE demo brief: ../../'), 'imagine-demo-brief.md');
assert.equal(imagineDemoBriefFilename('# Ordinary spec'), null);
for (const safeguard of ['missing configuration', 'Unresolved', 'save_output', 'Do not overwrite the source note', 'browser acceptance']) {
  assert.ok(imagineSkill.instructions.toLowerCase().includes(safeguard.toLowerCase()), safeguard);
}
console.log('IMAGINE brief: nine sections, required tables, exact build instruction, full source, safe export names and routing passed.');

const db = new PGlite();
try {
  process.env['NODE_ENV'] = 'test';
  process.env['DATABASE_URL'] = 'postgresql://isolated.invalid/offline';
  const { saveOutputVersion, getOutput, listOutputs } = await import('../src/ai/chatOutputs.js');
  await seedSkillFixture(db);
  await db.exec('CREATE TABLE ai_chat_sessions (id UUID PRIMARY KEY);');
  await db.exec(await readFile(new URL('../src/db/migrations/043_chat_outputs_decisions.sql', import.meta.url), 'utf8'));
  // Match the pg client surface used by the service; all writes stay in isolated in-memory PostgreSQL.
  const client = { query: (sql: string, values?: unknown[]) => db.query(sql, values), release() {} };
  const pool = { ...client, connect: async () => client } as unknown as Pool;
  const session = '11111111-1111-4111-8111-111111111111';
  const saved = await saveOutputVersion(pool, session, {
    title: 'IMAGINE demo brief', kind: 'spec', format: 'markdown', content: IMAGINE_DEMO_BRIEF_TEMPLATE, author: 'athena',
  });
  assert.equal(saved.version, 1);
  assert.equal((await getOutput(pool, saved.id))?.versions[0]?.content, IMAGINE_DEMO_BRIEF_TEMPLATE);
  const revised = IMAGINE_DEMO_BRIEF_TEMPLATE.replace('<name>', 'Claims Recovery');
  const revision = await saveOutputVersion(pool, session, { outputId: saved.id, content: revised, author: 'athena' });
  assert.equal(revision.version, 2);
  assert.equal((await listOutputs(pool, session)).length, 1);
  assert.equal((await getOutput(pool, saved.id))?.versions[1]?.content, revised);
  await assert.rejects(saveOutputVersion(pool, session, {
    outputId: saved.id, content: revised.replace('## 9.', '## Missing.'), author: 'athena',
  }), /requires section 9/);
  assert.equal((await getOutput(pool, saved.id))?.versions.length, 2, 'Invalid generated revision cannot replace a valid brief');
  console.log('IMAGINE Output persistence: exact Markdown, same-output revisions and rejection of incomplete generated briefs passed.');
} finally { await db.close(); }
