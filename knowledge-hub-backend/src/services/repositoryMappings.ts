import type { Pool } from 'pg';
import { env } from '../config/env.js';
import { NotFoundError, ValidationError } from '../types/errors.js';

export interface RepoTagMapping {
  id: string;
  tagId: string;
  tagName: string;
  tagColour: string | null;
  githubRepos: string[];
  gitlabPaths: string[];
  createdAt: string;
  updatedAt: string;
}

export function rowToMapping(row: Record<string, unknown>): RepoTagMapping {
  return {
    id:          row['id'] as string,
    tagId:       row['tag_id'] as string,
    tagName:     row['tag_name'] as string,
    tagColour:   row['tag_colour'] as string | null,
    githubRepos: row['github_repos'] as string[],
    gitlabPaths: row['gitlab_paths'] as string[],
    createdAt:   String(row['created_at']),
    updatedAt:   String(row['updated_at']),
  };
}

export async function readRepoTagMappings(db: Pick<Pool, 'query'>): Promise<RepoTagMapping[]> {
  const result = await db.query<Record<string, unknown>>(
    `SELECT m.id, m.tag_id, t.name AS tag_name, t.colour AS tag_colour,
            m.github_repos, m.gitlab_paths, m.created_at, m.updated_at
     FROM repo_tag_mappings m
     JOIN tags t ON t.id = m.tag_id
     ORDER BY t.name ASC, m.created_at ASC`,
  );
  return result.rows.map(rowToMapping);
}

export async function createRepoTagMapping(
  db: Pick<Pool, 'query'>,
  input: { tagId: string; githubRepos: string[]; gitlabPaths: string[] },
): Promise<RepoTagMapping> {
  const { tagId, githubRepos, gitlabPaths } = input;
  const tagCheck = await db.query('SELECT id FROM tags WHERE id = $1', [tagId]);
  if (tagCheck.rows.length === 0) throw new NotFoundError(`Tag ${tagId} not found`);

  const repos = Array.isArray(githubRepos) ? githubRepos.filter(Boolean) : [];
  const paths = Array.isArray(gitlabPaths) ? gitlabPaths.filter(Boolean) : [];

  const result = await db.query<Record<string, unknown>>(
    `INSERT INTO repo_tag_mappings (tag_id, github_repos, gitlab_paths)
         VALUES ($1, $2, $3)
         RETURNING id, tag_id, github_repos, gitlab_paths, created_at, updated_at`,
    [tagId, repos, paths],
  );

  const row = result.rows[0] as Record<string, unknown>;
  const tagRow = await db.query<{ name: string; colour: string | null }>(
    'SELECT name, colour FROM tags WHERE id = $1', [tagId],
  );
  const full = { ...row, tag_name: tagRow.rows[0]?.name ?? '', tag_colour: tagRow.rows[0]?.colour ?? null };
  return rowToMapping(full);
}

export async function updateRepoTagMapping(
  db: Pick<Pool, 'query'>,
  id: string,
  input: { tagId?: string | undefined; githubRepos?: string[] | undefined; gitlabPaths?: string[] | undefined },
): Promise<RepoTagMapping> {
  const { tagId, githubRepos, gitlabPaths } = input;
  const existing = await db.query('SELECT id FROM repo_tag_mappings WHERE id = $1', [id]);
  if (existing.rows.length === 0) throw new NotFoundError(`Mapping ${id} not found`);

  const fields: string[] = ['updated_at = NOW()'];
  const params: unknown[] = [id];
  const add = (col: string, val: unknown): void => {
    params.push(val);
    fields.push(`${col} = $${params.length}`);
  };

  if (tagId !== undefined) {
    const tagCheck = await db.query('SELECT id FROM tags WHERE id = $1', [tagId]);
    if (tagCheck.rows.length === 0) throw new NotFoundError(`Tag ${tagId} not found`);
    add('tag_id', tagId);
  }
  if (Array.isArray(githubRepos)) add('github_repos', githubRepos.filter(Boolean));
  if (Array.isArray(gitlabPaths)) add('gitlab_paths', gitlabPaths.filter(Boolean));

  await db.query(
    `UPDATE repo_tag_mappings SET ${fields.join(', ')} WHERE id = $1`,
    params,
  );

  const result = await db.query<Record<string, unknown>>(
    `SELECT m.id, m.tag_id, t.name AS tag_name, t.colour AS tag_colour,
                m.github_repos, m.gitlab_paths, m.created_at, m.updated_at
         FROM repo_tag_mappings m JOIN tags t ON t.id = m.tag_id
         WHERE m.id = $1`,
    [id],
  );
  return rowToMapping(result.rows[0] as Record<string, unknown>);
}

export async function deleteRepoTagMapping(db: Pick<Pool, 'query'>, id: string): Promise<void> {
  const result = await db.query('DELETE FROM repo_tag_mappings WHERE id = $1', [id]);
  if (result.rowCount === 0) throw new NotFoundError(`Mapping ${id} not found`);
}

interface ConnectedRepoRow {
  repo_full_name: string;
  provider: 'github' | 'gitlab';
}

interface FilingTagRow {
  id: string;
  name: string;
  parent_name: string | null;
}

interface MappingRow {
  repo_full_name: string;
  project_tag_id: string;
  project_tag_name: string;
  updated_at: string;
}

/** Bootstrap payload for the repo mapping settings page. */
export interface RepoProjectMappingConfig {
  repos: Array<{ repoFullName: string; provider: 'github' | 'gitlab' }>;
  filingTags: Array<{ id: string; name: string; parentName: string | null }>;
  mappings: Array<{ repoFullName: string; projectTagId: string; projectTagName: string; updatedAt: string }>;
}

/**
 * GET /api/repo-project-mappings/config
 * Returns connected repos, filing-role tags, and existing repo→project mappings.
 */
export async function readRepoProjectMappingConfig(db: Pick<Pool, 'query'>): Promise<RepoProjectMappingConfig> {
  const [repoResult, tagResult, mappingResult] = await Promise.all([
    db.query<ConnectedRepoRow>(
      `SELECT DISTINCT repo_full_name, provider
       FROM (
         SELECT UNNEST(github_repos) AS repo_full_name, 'github'::TEXT AS provider
         FROM projects
         WHERE COALESCE(array_length(github_repos, 1), 0) > 0
         UNION ALL
         SELECT UNNEST(gitlab_paths) AS repo_full_name, 'gitlab'::TEXT AS provider
         FROM projects
         WHERE COALESCE(array_length(gitlab_paths, 1), 0) > 0
         UNION ALL
         SELECT UNNEST(github_repos) AS repo_full_name, 'github'::TEXT AS provider
         FROM repo_tag_mappings
         WHERE COALESCE(array_length(github_repos, 1), 0) > 0
         UNION ALL
         SELECT UNNEST(gitlab_paths) AS repo_full_name, 'gitlab'::TEXT AS provider
         FROM repo_tag_mappings
         WHERE COALESCE(array_length(gitlab_paths, 1), 0) > 0
       ) repos
       WHERE repo_full_name IS NOT NULL AND repo_full_name <> ''
       ORDER BY provider ASC, repo_full_name ASC`,
    ),
    db.query<FilingTagRow>(
      `SELECT t.id, t.name, p.name AS parent_name
       FROM tags t
       LEFT JOIN tags p ON p.id = t.parent_id
       WHERE t.role = 'filing'
       ORDER BY COALESCE(p.name, t.name), t.parent_id NULLS FIRST, t.name`,
    ),
    db.query<MappingRow>(
      `SELECT rpm.repo_full_name, rpm.project_tag_id, t.name AS project_tag_name, rpm.updated_at
       FROM repo_project_mappings rpm
       JOIN tags t ON t.id = rpm.project_tag_id
       ORDER BY rpm.repo_full_name ASC`,
    ),
  ]);

  const seen = new Set<string>();
  const repos = repoResult.rows
    .map((r) => ({ repoFullName: r.repo_full_name, provider: r.provider }))
    .filter((r) => {
      const key = `${r.provider}:${r.repoFullName.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  if (env.GITHUB_CONTENT_STORE_REPO) {
    const repoLower = env.GITHUB_CONTENT_STORE_REPO.toLowerCase();
    const exists = repos.some((r) => r.provider === 'github' && r.repoFullName.toLowerCase() === repoLower);
    if (!exists) repos.unshift({ repoFullName: env.GITHUB_CONTENT_STORE_REPO, provider: 'github' });
  }

  return {
    repos,
    filingTags: tagResult.rows.map((t) => ({ id: t.id, name: t.name, parentName: t.parent_name })),
    mappings: mappingResult.rows.map((m) => ({
      repoFullName: m.repo_full_name,
      projectTagId: m.project_tag_id,
      projectTagName: m.project_tag_name,
      updatedAt: m.updated_at,
    })),
  };
}

/** Removes the project mapping for a repository (matched case-insensitively). */
export async function deleteRepoProjectMapping(db: Pick<Pool, 'query'>, repoFullName: string): Promise<void> {
  await db.query('DELETE FROM repo_project_mappings WHERE LOWER(repo_full_name) = LOWER($1)', [repoFullName]);
}

/** Maps a repository to a filing-role project tag, replacing any existing mapping. */
export async function saveRepoProjectMapping(db: Pick<Pool, 'query'>, repoFullName: string, projectTagId: string): Promise<void> {
  const tagCheck = await db.query<{ id: string }>(
    `SELECT id FROM tags WHERE id = $1 AND role = 'filing'`,
    [projectTagId],
  );
  if (tagCheck.rows.length === 0) {
    throw new ValidationError('projectTagId must reference an existing filing-role tag', { projectTagId: 'invalid' });
  }

  await db.query(
    `INSERT INTO repo_project_mappings (repo_full_name, project_tag_id)
         VALUES ($1, $2)
         ON CONFLICT (repo_full_name)
         DO UPDATE SET project_tag_id = EXCLUDED.project_tag_id, updated_at = NOW()`,
    [repoFullName, projectTagId],
  );
}
