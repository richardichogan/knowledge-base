import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const api = 'knowledge-hub-backend';
const web = 'knowledge-hub-web';
const sqlInputs = [`${api}/src/db/schema.sql`, `${api}/src/db/migrations`];
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function git(...args) {
  return execFileSync('git', ['--no-pager', ...args], { cwd: root, encoding: 'utf8' }).trimEnd();
}

export function checkWebVersion(version, revision) {
  if (!sha.test(revision) || version?.revision !== revision || typeof version.build !== 'string' || !/^[a-z0-9]+$/.test(version.build)) {
    throw new Error('Rebuild the web release with ATHENA_RELEASE_SHA set to the clean candidate commit.');
  }
  return version.build;
}

export function approvedMigrationChanges(changed, previousFiles, candidateFiles, allowMigrations) {
  if (!changed) return [];
  if (!allowMigrations) throw new Error(`Database inputs differ from the previous release. Stop before deployment:\n${changed}`);

  const previousMigrations = previousFiles.filter(name => name.startsWith(`${api}/src/db/migrations/`));
  const lastVersion = Math.max(0, ...previousMigrations.map(name => Number(name.match(/\/(\d+)_/)?.[1] ?? 0)));
  const added = [];
  for (const line of changed.split('\n')) {
    const match = /^A\t(knowledge-hub-backend\/src\/db\/migrations\/(\d+)_[a-z0-9_]+\.sql)$/.exec(line);
    if (!match || !candidateFiles.includes(match[1])) {
      throw new Error(`Only additive, consecutively numbered migrations are allowed in this release:\n${line}`);
    }
    added.push({ name: match[1], version: Number(match[2]) });
  }
  added.sort((a, b) => a.version - b.version);
  if (added.some((migration, index) => migration.version !== lastVersion + index + 1)) {
    throw new Error('New migration files must continue the existing migration sequence without gaps or duplicates.');
  }
  return added.map(migration => migration.name);
}

function webArtifacts(dir, prefix = '') {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const name = prefix + entry.name;
    if (entry.isDirectory()) files.push(...webArtifacts(path, `${name}/`));
    else if (entry.isFile()) {
      const bytes = readFileSync(path);
      files.push({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    } else throw new Error(`Unexpected non-file in web release: ${name}`);
  }
  return files;
}

/** Local evidence only: this does not attest to the deployed image or the database ledger. */
function releaseManifest(previous, allowMigrations = false) {
  if (!sha.test(previous) || git('cat-file', '-t', previous) !== 'commit') {
    throw new Error('Supply the full, verified previous application commit.');
  }
  const revision = git('rev-parse', 'HEAD');
  const dirty = () => git('status', '--porcelain', '--untracked-files=all', '--', api, web, 'scripts', 'package.json', 'package-lock.json');
  if (dirty()) throw new Error('Commit all release inputs before collecting evidence.');
  const changed = git('diff', '--name-status', previous, revision, '--', ...sqlInputs);
  const previousDatabase = git('ls-tree', '-r', '--name-only', previous, '--', ...sqlInputs).split('\n').filter(name => name.endsWith('.sql'));
  const database = git('ls-tree', '-r', '--name-only', revision, '--', ...sqlInputs).split('\n').filter(name => name.endsWith('.sql'));
  const migrationChanges = approvedMigrationChanges(changed, previousDatabase, database, allowMigrations)
    .map(name => {
      const bytes = execFileSync('git', ['show', `${revision}:${name}`], { cwd: root });
      return { name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    });
  if (!database.includes(sqlInputs[0]) || database.length < 2) throw new Error('Missing schema or migration inventory.');
  const lockfiles = [api, web].map(pkg => {
    const name = `${pkg}/package-lock.json`;
    const bytes = execFileSync('git', ['show', `${revision}:${name}`], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    return { name, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  const dist = join(root, web, 'dist');
  if (!lstatSync(dist).isDirectory()) throw new Error('Expected a real web build directory.');
  const files = webArtifacts(dist).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  if (!files.some(file => file.name === 'index.html' && file.bytes > 0) ||
      !files.some(file => file.name.startsWith('assets/') && file.name.endsWith('.js') && file.bytes > 0)) {
    throw new Error('Web release is missing the entry page or compiled JavaScript.');
  }
  const build = checkWebVersion(JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8')), revision);
  if (revision !== git('rev-parse', 'HEAD') || dirty()) throw new Error('Release inputs changed during collection.');
  return { revision, previous, node: process.version, lockfiles, database, migrationChanges, web: { build, files } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length < 3 || process.argv.length > 4 || (process.argv[3] && process.argv[3] !== '--allow-migrations')) {
    throw new Error('Usage: node scripts/release-manifest.mjs <previous-commit> [--allow-migrations]');
  }
  console.log(JSON.stringify(releaseManifest(process.argv[2], process.argv[3] === '--allow-migrations'), null, 2));
}
