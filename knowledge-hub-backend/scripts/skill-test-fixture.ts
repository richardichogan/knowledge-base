import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { parseSkillConfig, skillTemplate } from '../src/ai/skillConfig.js';

const migration = readFileSync(new URL('../src/db/migrations/183_athena_skills.sql', import.meta.url), 'utf8');
const seeds = [...migration.matchAll(/\$skill\$([\s\S]*?)\$skill\$/g)]
  .map(match => parseSkillConfig(match[1]!));
const seed = seeds.find(config => config.name === 'IMAGINE demo brief');
if (!seed?.contract) throw new Error('Missing IMAGINE skill seed.');
const blog = seeds.find(config => config.name === 'Blog Post');
if (!blog) throw new Error('Missing Blog Post skill seed.');

export const blogSkill = blog;
export const imagineSkill = seed;
export const imagineContract = seed.contract;
export const imagineTemplate = skillTemplate(imagineContract);

export async function seedSkillFixture(db: PGlite): Promise<void> {
  await db.exec(`CREATE TABLE athena_memories (
    id uuid PRIMARY KEY, kind text NOT NULL, content text NOT NULL, scope_type text NOT NULL,
    scope_value text, status text NOT NULL, origin text NOT NULL, source_session_id uuid, source_excerpt text,
    last_applied_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(), revision integer NOT NULL DEFAULT 1
  )`);
  await db.query(`INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
    VALUES ('64b57f95-5133-4f4f-aa0a-b1c119118503','instruction',$1,'skill','imagine-demo-brief','active','manual')`,
  [JSON.stringify(imagineSkill)]);
}
