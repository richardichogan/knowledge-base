import { unzipSync } from 'fflate';
import { DEMO_PACKAGE_FILES, DEMO_PACKAGE_LIMITS } from '../../../knowledge-hub-backend/src/utils/scriptDemoPackage';

export type DemoPackageFiles = { manifest: string; script: string; plan: string };

/** Reads a demo package zip (docs/athena-demo-package.md): exactly manifest.json, script.md and plan.json at its root, at most 1 MB unzipped. */
export function readDemoPackageZip(bytes: Uint8Array): DemoPackageFiles {
  const limit = DEMO_PACKAGE_LIMITS.totalBytes;
  if (bytes.byteLength > limit) throw new Error('The demo package is larger than 1 MB. Nothing was imported.');
  const names: string[] = [];
  let total = 0;
  let entries: Record<string, Uint8Array>;
  try {
    // The filter sees each entry's declared size before inflating, so an oversized archive is refused unread.
    entries = unzipSync(bytes, { filter: file => {
      names.push(file.name);
      total += file.originalSize;
      return total <= limit && (DEMO_PACKAGE_FILES as readonly string[]).includes(file.name);
    } });
  } catch {
    throw new Error('This file is not a readable .zip archive. Nothing was imported.');
  }
  if (total > limit) throw new Error('The unzipped demo package is larger than 1 MB. Nothing was imported.');
  if (new Set(names).size !== names.length) throw new Error('The zip must contain each package file exactly once. Duplicate entries were found. Nothing was imported.');
  const unexpected = names.filter(name => !(DEMO_PACKAGE_FILES as readonly string[]).includes(name));
  if (unexpected.length) {
    throw new Error(`The zip must contain only ${DEMO_PACKAGE_FILES.join(', ')} at its root, with no folders. Remove: ${unexpected.slice(0, 5).join(', ')}${unexpected.length > 5 ? '…' : ''}. Nothing was imported.`);
  }
  const missing = DEMO_PACKAGE_FILES.filter(name => !entries[name]);
  if (missing.length) throw new Error(`The zip is missing ${missing.join(', ')}. Nothing was imported.`);
  const text = (name: typeof DEMO_PACKAGE_FILES[number]): string => {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(entries[name]!); }
    catch { throw new Error(`${name} is not UTF-8 text. Nothing was imported.`); }
  };
  return { manifest: text('manifest.json'), script: text('script.md'), plan: text('plan.json') };
}
