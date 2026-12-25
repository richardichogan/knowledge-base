import { api } from '../services/api';
import { requireApiData } from '../services/apiError';
import { diagramExportBlob, diagramSvg } from '../features/diagram/diagramExport';
import { displayPages, pageView } from '../features/diagram/diagramPages';
import type { DiagramDocument } from '../features/diagram/diagramTypes';

export interface DiagramPicture {
  title: string;
  pages: Array<{ id: string; name: string }>;
  document: DiagramDocument;
  assets: Map<string, Blob>;
}

/** Loads the saved diagram and its image assets, so a note shows what the diagram holds now. */
export async function loadDiagramPicture(canvasId: string): Promise<DiagramPicture> {
  const [canvas, snapshot] = await Promise.all([api.getCanvas(canvasId), api.getDiagram(canvasId)]);
  const saved = requireApiData(snapshot);
  const assets = new Map<string, Blob>();
  for (const node of saved.document.nodes) {
    if (node.kind === 'image' && node.assetId && !assets.has(node.assetId)) {
      assets.set(node.assetId, await api.getDiagramAsset(canvasId, node.assetId));
    }
  }
  return {
    title: requireApiData(canvas).title,
    pages: displayPages(saved.document).map(page => ({ id: page.id, name: page.name })),
    document: saved.document,
    assets,
  };
}

/** The whole diagram, or one page of it when the block names a page that still exists. */
export function pictureDocument(picture: DiagramPicture, pageId: string): DiagramDocument {
  return pageId !== '' && picture.pages.some(page => page.id === pageId) && (picture.document.pages?.length ?? 0) > 0
    ? pageView(picture.document, pageId) : picture.document;
}

export async function diagramPictureSvg(picture: DiagramPicture, pageId: string): Promise<string> {
  return diagramSvg(pictureDocument(picture, pageId), picture.assets, 'white');
}

export async function diagramPicturePng(canvasId: string, pageId: string): Promise<Blob> {
  const picture = await loadDiagramPicture(canvasId);
  return diagramExportBlob(pictureDocument(picture, pageId), picture.assets, 'png', 'white');
}
