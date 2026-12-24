/**
 * services/diagramImportService.ts — imports a diagram file as one new Athena
 * diagram (each file page becomes a diagram page), never overwriting an
 * existing one. Embedded pictures are stored as the diagram's own assets; a
 * picture the asset rules reject becomes a labelled box and is reported.
 */
import { randomUUID } from 'node:crypto';
import { createCanvas, deleteCanvas } from './canvasService.js';
import { saveDiagram, uploadAsset } from './diagramService.js';
import { parseDiagramFile } from './diagramFileText.js';
import { ValidationError } from '../types/errors.js';
import type { DiagramDocument } from '../types/diagram.js';

export interface ImportedDiagram { id: string; title: string; pages: string[]; shapes: number; connectors: number; notes: string[] }

const TITLE_MAX = 200;
const PAGE_NAME_MAX = 80;

function baseTitle(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.(drawio|dio|xml|vsdx|vsdm)$/i, '').replace(/\.drawio$/i, '').trim();
  return base === '' ? 'Imported diagram' : base;
}

export async function importDiagramFile(bytes: Buffer, fileName: string, project: string | null = null): Promise<ImportedDiagram[]> {
  const pages = (await parseDiagramFile(bytes, fileName)).filter(p => p.document.nodes.length > 0);
  if (pages.length === 0) throw new ValidationError('That file has no shapes to import.', { file: 'empty' });
  const title = baseTitle(fileName).slice(0, TITLE_MAX);
  const canvas = await createCanvas({ title, canvasType: 'diagram', ...(project !== null ? { project } : {}) });
  try {
    const notes: string[] = [];
    const stored = new Map<string, string>();
    let rejected = 0;
    for (const page of pages) {
      for (const image of page.images) {
        try { stored.set(image.assetId, (await uploadAsset(canvas.id, image.bytes, image.contentType, image.name)).asset.id); }
        catch (err) { if (err instanceof ValidationError) rejected += 1; else throw err; }
      }
      notes.push(...page.notes.map(note => pages.length === 1 ? note : `${page.name}: ${note}`));
    }
    if (rejected > 0) notes.push(`${rejected.toString()} embedded picture${rejected === 1 ? '' : 's'} could not be stored and became labelled boxes.`);
    const named = pages.map((page, i) => ({ id: randomUUID(), name: (page.name.trim() || `Page ${(i + 1).toString()}`).slice(0, PAGE_NAME_MAX), page }));
    const first = pages[0]!.document;
    const document: DiagramDocument = {
      ...first,
      nodes: named.flatMap(({ id, page }) => page.document.nodes.map(n => {
        const placed = pages.length === 1 ? n : { ...n, pageId: id };
        if (placed.assetId === null) return placed;
        const assetId = stored.get(placed.assetId);
        return assetId !== undefined ? { ...placed, assetId } : { ...placed, kind: 'process' as const, assetId: null, icon: null, header: '' };
      })),
      edges: pages.flatMap(page => page.document.edges),
      ...(pages.length > 1 ? { pages: named.map(({ id, name }) => ({ id, name })) } : {}),
    };
    const saved = await saveDiagram(canvas.id, { revision: 0, document });
    return [{ id: canvas.id, title, pages: named.map(p => p.name), shapes: saved.document.nodes.length, connectors: saved.document.edges.length, notes }];
  } catch (err) {
    await deleteCanvas(canvas.id).catch(() => undefined);
    throw err;
  }
}
