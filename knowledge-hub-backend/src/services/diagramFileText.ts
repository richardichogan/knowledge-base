/**
 * services/diagramFileText.ts — reading draw.io and Visio files without the
 * database: format detection, parsing into import pages, and a plain-text
 * outline (page names, shape labels, connections) for Library search and reading.
 */
import { parseDrawio } from './drawioImport.js';
import { parseVisio } from './visioImport.js';
import type { ImportedPage } from './diagramImportModel.js';
import { ValidationError } from '../types/errors.js';

export type DiagramFileFormat = 'drawio' | 'visio';

const MIN_ARCHIVE_LENGTH = 4;
const ZIP_SIGNATURE_PREFIX = Buffer.from('PK');

/** The format of a diagram file, from its contents first and its name second. */
export function diagramFileFormat(bytes: Buffer, fileName: string): DiagramFileFormat {
  if (bytes.length >= MIN_ARCHIVE_LENGTH && bytes.subarray(0, ZIP_SIGNATURE_PREFIX.length).equals(ZIP_SIGNATURE_PREFIX)) {
    if (/\.vsd[xm]$/i.test(fileName) || bytes.includes(Buffer.from('visio/'))) return 'visio';
    throw new ValidationError('That zip file is not a Visio drawing (.vsdx).', { file: 'unsupported' });
  }
  if (/\.vsd$/i.test(fileName)) throw new ValidationError('Old-style Visio .vsd files can’t be read. Save it as .vsdx in Visio first.', { file: 'unsupported' });
  return 'drawio';
}

export async function parseDiagramFile(bytes: Buffer, fileName: string): Promise<ImportedPage[]> {
  if (bytes.length === 0) throw new ValidationError('The file is empty.', { file: 'empty' });
  return diagramFileFormat(bytes, fileName) === 'visio' ? parseVisio(bytes) : parseDrawio(bytes.toString('utf8'));
}

const plain = (label: string): string => label.replace(/\*\*|\*/g, '').replace(/\s*\n\s*/g, ' / ').trim();

/** Each page as a heading, its labelled shapes, then its connections ("A → B: label"). */
export async function parseDiagramPages(bytes: Buffer, fileName: string): Promise<string> {
  const pages = await parseDiagramFile(bytes, fileName);
  return pages.map((page) => {
    const byId = new Map(page.document.nodes.map(n => [n.id, n]));
    const shapes = page.document.nodes.map(n => plain(n.label)).filter(Boolean);
    const links = page.document.edges.map((e) => {
      const from = plain(byId.get(e.sourceId)?.label ?? '') || 'shape';
      const to = plain(byId.get(e.targetId)?.label ?? '') || 'shape';
      const label = plain(e.label);
      return `${from} → ${to}${label !== '' ? `: ${label}` : ''}`;
    });
    return [`## ${page.name}`, ...(shapes.length ? ['Shapes:', ...shapes.map(s => `- ${s}`)] : []), ...(links.length ? ['Connections:', ...links.map(l => `- ${l}`)] : [])].join('\n');
  }).join('\n\n');
}
