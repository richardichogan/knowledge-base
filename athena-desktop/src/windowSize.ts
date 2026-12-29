/** Pixel size of a window offered for capture (Windows), so the Record dialog can show it. */
import * as koffi from 'koffi';

type Bounds = (hwnd: number, attribute: number, rect: Record<string, number>, size: number) => number;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const RECT_SIZE = 16;
let bounds: Bounds | null | undefined;

function load(): Bounds | null {
  if (bounds !== undefined) return bounds;
  try {
    koffi.struct('AthenaRecordRect', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
    bounds = koffi.load('dwmapi.dll').func('int __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attribute, _Out_ AthenaRecordRect *rect, uint32_t size)') as Bounds;
  } catch { bounds = null; }
  return bounds;
}

/** The visible size of a "window:<hwnd>:<n>" capture source, in screen pixels; null when it cannot be read. */
export function windowPixelSize(sourceId: string): { width: number; height: number } | null {
  const rect = windowPixelRect(sourceId);
  return rect === null ? null : { width: rect.width, height: rect.height };
}

/** The visible bounds of a "window:<hwnd>:<n>" capture source, in screen pixels; null when it cannot be read or has closed. */
export function windowPixelRect(sourceId: string): { x: number; y: number; width: number; height: number } | null {
  if (process.platform !== 'win32') return null;
  const hwnd = Number(/^window:(\d+):/.exec(sourceId)?.[1]);
  const read = load();
  if (!read || !Number.isSafeInteger(hwnd) || hwnd <= 0) return null;
  try {
    const rect: Record<string, number> = {};
    if (read(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, rect, RECT_SIZE) !== 0) return null;
    const x = rect['left'] ?? 0, y = rect['top'] ?? 0;
    const width = (rect['right'] ?? 0) - x, height = (rect['bottom'] ?? 0) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  } catch { return null; }
}
