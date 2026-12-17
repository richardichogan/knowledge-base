import { ValidationError } from '../types/errors.js';

/** Request validation shared by the Build routes and the build spec service, so both accept exactly the same input. */
const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;
const DEFAULT_MAX_FIELD_CHARS = 500;
const MAX_REF_CHARS = 200;
const MAX_PARALLEL_LIMIT = 5;

/** Trimmed text, or undefined when absent; rejects other types, missing required values and over-long text. */
export function str(v: unknown, field: string, { required = false, max = DEFAULT_MAX_FIELD_CHARS } = {}): string | undefined {
  if (v === undefined || v === null) {
    if (required) throw new ValidationError(`${field} is required`, { [field]: 'required' });
    return undefined;
  }
  if (typeof v !== 'string') throw new ValidationError(`${field} must be a string`, { [field]: 'must be a string' });
  const value = v.trim();
  if (required && value === '') throw new ValidationError(`${field} is required`, { [field]: 'required' });
  if (value.length > max) throw new ValidationError(`${field} is too long`, { [field]: `max ${max.toString()} characters` });
  return value;
}

export function repoOf(v: unknown, required = false): string | undefined {
  const repo = str(v, 'repo', { required, max: MAX_REF_CHARS });
  if (repo !== undefined && !REPO_RE.test(repo)) throw new ValidationError('repo must be owner/name', { repo: 'expected owner/name' });
  return repo;
}

/** A base branch name; an empty value means the repository's default branch. */
export function branchOf(v: unknown): string | undefined {
  const branch = str(v, 'baseBranch', { max: MAX_REF_CHARS });
  if (branch !== undefined && branch !== '' && !BRANCH_RE.test(branch)) {
    throw new ValidationError('Invalid branch name', { baseBranch: 'invalid' });
  }
  return branch === '' ? undefined : branch;
}

export function maxParallelOf(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_PARALLEL_LIMIT) {
    throw new ValidationError('maxParallel must be 1–5', { maxParallel: '1–5' });
  }
  return v;
}

export function boolOf(v: unknown, field: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') throw new ValidationError(`${field} must be true or false`, { [field]: 'boolean' });
  return v;
}
