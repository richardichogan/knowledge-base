/**
 * build/specFromOutput.ts — creates an Athena Build spec from an Athena chat output.
 * Used by POST /api/build/specs/from-output.
 */
import type { Pool } from 'pg';
import { NotFoundError } from '../types/errors.js';
import { boolOf, branchOf, repoOf, str } from './buildInput.js';
import * as store from './buildStore.js';

const MAX_SPEC_CHARS = 60_000;
const MAX_TITLE_CHARS = 200;

/** `body` is the raw request body; its fields are validated only once the output is found. */
export async function createSpecFromOutput(db: Pool, outputId: string, body: Record<string, unknown>): Promise<store.BuildSpec> {
  const { rows } = await db.query<{ title: string; content: string }>(
    `SELECT o.title, v.content
       FROM chat_outputs o
       JOIN LATERAL (SELECT content FROM chat_output_versions WHERE output_id = o.id ORDER BY version DESC LIMIT 1) v ON true
      WHERE o.id::text = $1`, [outputId]);
  const row = rows[0];
  if (row === undefined) throw new NotFoundError('Chat output');
  const spec = await store.createSpec({
    title: row.title.slice(0, MAX_TITLE_CHARS), specMarkdown: row.content.slice(0, MAX_SPEC_CHARS),
    repo: repoOf(body['repo'], true) as string, baseBranch: branchOf(body['baseBranch']),
    useWorkBranch: boolOf(body['useWorkBranch'], 'useWorkBranch'),
    projectId: str(body['projectId'], 'projectId', { max: 100 }) ?? null, chatOutputId: outputId,
  }, db);
  await store.addEvent(spec.id, null, 'created', 'Spec created from an Athena output', {}, db);
  return spec;
}
