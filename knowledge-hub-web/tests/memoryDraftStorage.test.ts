import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { MemoryDraft } from '../src/hooks/memoryDraftStorage';

async function fixture() {
  const entries = new Map<string, string>();
  const harness = { identity: 'account-a' as string | null };
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('../src/hooks/memoryDraftStorage.ts', import.meta.url))],
    bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'silent',
    plugins: [{
      name: 'identity-fixture',
      setup(builder) {
        builder.onResolve({ filter: /services\/auth$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: 'export const noteDraftIdentity = { get: () => globalThis.harness.identity };',
        }));
      },
    }],
  });
  const module = { exports: {} };
  const sandbox = createContext({ module, exports: module.exports, harness, sessionStorage: {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  } });
  runInContext(bundled.outputFiles[0]!.text, sandbox);
  return { harness, entries, storage: module.exports as typeof import('../src/hooks/memoryDraftStorage') };
}

test('a late save never deletes a newer local memory draft', async () => {
  const { storage } = await fixture();
  const first: MemoryDraft = { content: 'first', scopeType: 'global', scopeValue: '', revision: 1, token: 'lease' };
  storage.writeMemoryDraft('entry', first);
  const submitted = storage.readMemoryDraft('entry');
  storage.writeMemoryDraft('entry', { ...first, content: 'newer' });
  assert.equal(storage.removeMemoryDraftIfUnchanged('entry', submitted), false);
  assert.equal(storage.readMemoryDraft('entry')?.content, 'newer');
  assert.equal(storage.removeMemoryDraftIfUnchanged('entry', storage.readMemoryDraft('entry')), true);
  assert.equal(storage.readMemoryDraft('entry'), null);
});

test('draft recovery is scoped to the signed-in identity and preserves invalid data', async () => {
  const { harness, storage, entries } = await fixture();
  storage.writeNewMemoryDraft('rules', { content: 'draft', scopeType: 'global', scopeValue: '' });
  harness.identity = 'account-b';
  assert.equal(storage.readNewMemoryDraft('rules'), null);
  harness.identity = 'account-a';
  assert.equal(storage.readNewMemoryDraft('rules')?.content, 'draft');
  entries.set('athena-memory-draft:account-a:entry', '{invalid');
  assert.throws(() => storage.readMemoryDraft('entry'));
  assert.equal(entries.get('athena-memory-draft:account-a:entry'), '{invalid');
  harness.identity = null;
  assert.throws(() => storage.readMemoryDraft('entry'));
});
