/**
 * services/diagramImportService.ts — imports a diagram file as new Athena
 * diagrams (one per page), never overwriting an existing one. Embedded
 * pictures are stored as the diagram's own assets; a picture the asset rules
 * reject becomes a labelled box and is reported.
 */
import { createCanvas, deleteCanvas } from './canvasService.js';
import { saveDiagram, uploadAsset } from './diagramService.js';
import { parseDiagramFile } from './diagramFileText.js';
import { ValidationError } from '../types/errors.js';

export interface ImportedDiagram { id: string; title: string; page: string; shapes: number; connectors: number; notes: string[] }

const TITLE_MAX = 200;

function baseTitle(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.(drawio|dio|xml|vsdx|vsdm)$/i, '').replace(/\.drawio$/i, '').trim();
  return base === '' ? 'Imported diagram' : base;
}

export async function importDiagramFile(bytes: Buffer, fileName: string, project: string | null = null): Promise<ImportedDiagram[]> {
  const pages = (await parseDiagramFile(bytes, fileName)).filter(p => p.document.nodes.length > 0);
  if (pages.length === 0) throw new ValidationError('That file has no shapes to import.', { file: 'empty' });
  const base = baseTitle(fileName);
  const out: ImportedDiagram[] = [];
  for (const page of pages) {
    const title = (pages.length === 1 ? base : `${base} – ${page.name}`).slice(0, TITLE_MAX);
    const canvas = await createCanvas({ title, canvasType: 'diagram', ...(project !== null ? { project } : {}) });
    try {
      const notes = [...page.notes];
      const stored = new Map<string, string>();
      let rejected = 0;
      for (const image of page.images) {
        try { stored.set(image.assetId, (await uploadAsset(canvas.id, image.bytes, image.contentType, image.name)).asset.id); }
        catch (err) { if (err instanceof ValidationError) rejected += 1; else throw err; }
      }
      if (rejected > 0) notes.push(`${rejected.toString()} embedded picture${rejected === 1 ? '' : 's'} could not be stored and became labelled boxes.`);
      const document = {
        ...page.document,
        nodes: page.document.nodes.map(n => {
          if (n.assetId === null) return n;
          const assetId = stored.get(n.assetId);
          return assetId !== undefined ? { ...n, assetId } : { ...n, kind: 'process' as const, assetId: null, icon: null, header: '' };
        }),
      };
      const saved = await saveDiagram(canvas.id, { revision: 0, document });
      out.push({ id: canvas.id, title, page: page.name, shapes: saved.document.nodes.length, connectors: saved.document.edges.length, notes });
    } catch (err) {
      await deleteCanvas(canvas.id).catch(() => undefined);
      throw err;
    }
  }
  return out;
}
