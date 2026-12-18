import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const ts = createRequire(join(root, 'knowledge-hub-backend', 'package.json'))('typescript');

function sourceFiles() {
  const files = [];
  for (const pkg of readdirSync(root, { withFileTypes: true })) {
    if (!pkg.isDirectory() || !/^(athena-|knowledge-hub-)/.test(pkg.name)) continue;
    const dir = join(root, pkg.name, 'src');
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (/\.tsx?$/.test(file) && !file.endsWith('.d.ts')) {
        files.push(`${pkg.name}/src/${file.replaceAll('\\', '/')}`);
      }
    }
  }
  return files;
}

function sourcePath(graph, from, specifier) {
  const pkg = from.split('/')[0];
  const path = specifier.startsWith('@/') ? `${pkg}/src/${specifier.slice(2)}`
    : posix.join(posix.dirname(from), specifier);
  const base = path.replace(/\.[jt]sx?$/, '');
  return ['.ts', '.tsx', '/index.ts', '/index.tsx'].map(ext => base + ext).find(file => graph.has(file));
}

export function sourceBoundaries(files, read) {
  const graph = new Map(files.map(file => [file, new Set()]));
  const findings = new Set();
  for (const [from, deps] of graph) {
    const source = ts.createSourceFile(from, read(from), ts.ScriptTarget.Latest, true);
    function record(specifier, eager) {
      if (!specifier?.startsWith('.') && !specifier?.startsWith('@/')) return;
      const to = sourcePath(graph, from, specifier);
      if (!to) return;
      if (from.split('/')[0] !== to.split('/')[0]) findings.add(`private source: ${from} -> ${to}`);
      if (to.startsWith('knowledge-hub-backend/src/routes/') && !from.startsWith('knowledge-hub-backend/src/routes/')
          && from !== 'knowledge-hub-backend/src/app.ts') findings.add(`router dependency: ${from} -> ${to}`);
      if (eager) deps.add(to);
    }
    function visit(node, deferred = false) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const bindings = node.importClause?.namedBindings ?? node.exportClause;
        const onlyTypes = bindings?.elements?.length > 0 && bindings.elements.every(element => element.isTypeOnly);
        record(node.moduleSpecifier?.text, !node.importClause?.isTypeOnly && !node.isTypeOnly &&
          (!!node.importClause?.name || !onlyTypes));
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        record(node.argument.literal.text, false);
      } else if (ts.isCallExpression(node) && node.arguments.length &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
           (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
          ts.isStringLiteralLike(node.arguments[0])) {
        // A module-scope require or awaited import blocks initialisation. Lazy loads still count for ownership.
        const synchronous = ts.isIdentifier(node.expression);
        const awaited = ts.isAwaitExpression(node.parent);
        record(node.arguments[0].text, !deferred && (synchronous || awaited));
      } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
        record(node.moduleReference.expression.text, !node.isTypeOnly);
      }
      // Routers translate HTTP and call domain operations; queries and transactions belong to the domain.
      if (from.startsWith('knowledge-hub-backend/src/routes/') && ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) && ['query', 'connect'].includes(node.expression.name.text)) {
        findings.add(`router data access: ${from}`);
      }
      const lazy = deferred || ts.isFunctionLike(node) ||
        (ts.isPropertyDeclaration(node) && !node.modifiers?.some(mod => mod.kind === ts.SyntaxKind.StaticKeyword));
      ts.forEachChild(node, child => visit(child, lazy));
    }
    visit(source);
  }

  // An edge participates in a cycle exactly when its target can reach its source.
  function reaches(from, target, visited) {
    if (from === target) return true;
    if (visited.has(from)) return false;
    visited.add(from);
    for (const next of graph.get(from)) {
      if (reaches(next, target, visited)) return true;
    }
    return false;
  }

  for (const [from, deps] of graph) {
    for (const to of deps) if (reaches(to, from, new Set())) findings.add(`cycle: ${from} -> ${to}`);
  }
  return [...findings].sort();
}

function check() {
  const files = sourceFiles();
  const edges = sourceBoundaries(files, file => readFileSync(join(root, file), 'utf8'));
  if (process.argv.includes('--print')) {
    console.log(edges.join('\n'));
    return;
  }
  const baseline = new Set(readFileSync(new URL('./source-boundaries.txt', import.meta.url), 'utf8').trim().split(/\r?\n/).filter(Boolean));
  const added = edges.filter(edge => !baseline.delete(edge));
  if (added.length || baseline.size) {
    for (const edge of added) console.error(`New dependency: ${edge}`);
    for (const edge of baseline) console.error(`Remove resolved baseline entry: ${edge}`);
    process.exitCode = 1;
  } else {
    console.log(`Checked ${files.length} TypeScript sources; ${edges.length} existing boundary exceptions.`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) check();
