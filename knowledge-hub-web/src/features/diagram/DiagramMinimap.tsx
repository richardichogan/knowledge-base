import React, { useRef } from 'react';
import type { DiagramDocument } from './diagramTypes';
import type { Viewport } from './diagramGeometry';

const WIDTH = 176;
const HEIGHT = 120;
const PAD = 6;

interface Props {
  doc: DiagramDocument;
  sheet: { width: number; height: number };
  onPan: (view: Viewport) => void;
  avoidLegend?: boolean;
}

/** Overview of the current page with the visible area; click or drag to move the view. */
export function DiagramMinimap({ doc, sheet, onPan, avoidLegend = false }: Props): React.ReactElement | null {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const v = doc.viewport;
  if (doc.nodes.length === 0 || sheet.width === 0 || v.zoom <= 0) return null;

  const visible = { x: -v.x / v.zoom, y: -v.y / v.zoom, width: sheet.width / v.zoom, height: sheet.height / v.zoom };
  let minX = visible.x; let minY = visible.y;
  let maxX = visible.x + visible.width; let maxY = visible.y + visible.height;
  for (const n of doc.nodes) {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width); maxY = Math.max(maxY, n.y + n.height);
  }
  const scale = Math.min((WIDTH - PAD * 2) / Math.max(1, maxX - minX), (HEIGHT - PAD * 2) / Math.max(1, maxY - minY));
  const ox = PAD + ((WIDTH - PAD * 2) - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = PAD + ((HEIGHT - PAD * 2) - (maxY - minY) * scale) / 2 - minY * scale;

  const panTo = (e: React.PointerEvent<SVGSVGElement>): void => {
    const box = svgRef.current?.getBoundingClientRect();
    if (box === undefined) return;
    const wx = (e.clientX - box.left - ox) / scale;
    const wy = (e.clientY - box.top - oy) / scale;
    onPan({ x: sheet.width / 2 - wx * v.zoom, y: sheet.height / 2 - wy * v.zoom, zoom: v.zoom });
  };

  const containers = new Set(['container', 'swimlane']);
  return (
    <div className={`dg-minimap${avoidLegend && doc.legend?.visible && doc.legend.position.endsWith('right') ? ' dg-minimap--left' : ''}`} aria-label="Diagram overview" role="group">
      <svg
        ref={svgRef} width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH.toString()} ${HEIGHT.toString()}`}
        onPointerDown={(e) => { e.stopPropagation(); dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); panTo(e); }}
        onPointerMove={(e) => { if (dragging.current) panTo(e); }}
        onPointerUp={(e) => { dragging.current = false; e.currentTarget.releasePointerCapture(e.pointerId); }}
        onPointerCancel={() => { dragging.current = false; }}
      >
        <title>Click or drag to move the view</title>
        {doc.nodes.map(n => (
          <rect key={n.id} className={containers.has(n.kind) ? 'dg-minimap__group' : 'dg-minimap__shape'}
            x={ox + n.x * scale} y={oy + n.y * scale} width={Math.max(1, n.width * scale)} height={Math.max(1, n.height * scale)} />
        ))}
        <rect className="dg-minimap__view" x={ox + visible.x * scale} y={oy + visible.y * scale}
          width={visible.width * scale} height={visible.height * scale} />
      </svg>
    </div>
  );
}
