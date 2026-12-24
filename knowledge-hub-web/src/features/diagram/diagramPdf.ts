/**
 * A minimal PDF writer: one page per JPEG image, each page sized to the image's
 * drawn size. Diagrams are rendered to high-resolution JPEGs first, so the PDF
 * is raster (exact look, not selectable text).
 */

export interface PdfImagePage {
  /** Baseline JPEG bytes. */
  jpeg: Uint8Array;
  /** Pixel size of the JPEG. */
  pixelWidth: number;
  pixelHeight: number;
  /** Page size in points (1/72 inch). */
  width: number;
  height: number;
}

/** Acrobat's page size limit, in points (200 inches). */
export const PDF_MAX_PAGE_POINTS = 14_400;

function pdfText(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i += 1) hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/** Scales a page down to fit within the PDF page size limit, keeping its aspect. */
export function fitPdfPage(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, PDF_MAX_PAGE_POINTS / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale * 100) / 100), height: Math.max(1, Math.round(height * scale * 100) / 100) };
}

export function buildPdf(pages: PdfImagePage[], title: string): Uint8Array<ArrayBuffer> {
  if (pages.length === 0) throw new Error('There is nothing to put in the PDF.');
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: Uint8Array | string): void => {
    const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  // Objects: 1 catalog, 2 page tree, 3 info, then per page: page, contents, image.
  const pageObj = (i: number): number => 4 + i * 3;
  const begin = (id: number): void => { offsets[id] = length; push(`${id.toString()} 0 obj\n`); };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  begin(1); push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  begin(2); push(`<< /Type /Pages /Count ${pages.length.toString()} /Kids [${pages.map((_, i) => `${pageObj(i).toString()} 0 R`).join(' ')}] >>\nendobj\n`);
  begin(3); push(`<< /Title ${pdfText(title)} /Producer ${pdfText('Athena')} >>\nendobj\n`);
  pages.forEach((page, i) => {
    const id = pageObj(i);
    const { width, height } = fitPdfPage(page.width, page.height);
    begin(id);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width.toString()} ${height.toString()}] /Resources << /XObject << /Im0 ${(id + 2).toString()} 0 R >> >> /Contents ${(id + 1).toString()} 0 R >>\nendobj\n`);
    const content = `q ${width.toString()} 0 0 ${height.toString()} 0 0 cm /Im0 Do Q`;
    begin(id + 1); push(`<< /Length ${content.length.toString()} >>\nstream\n${content}\nendstream\nendobj\n`);
    begin(id + 2);
    push(`<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth.toString()} /Height ${page.pixelHeight.toString()} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length.toString()} >>\nstream\n`);
    push(page.jpeg);
    push('\nendstream\nendobj\n');
  });
  const count = 4 + pages.length * 3;
  const xref = length;
  push(`xref\n0 ${count.toString()}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) push(`${(offsets[id] ?? 0).toString().padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${count.toString()} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref.toString()}\n%%EOF\n`);

  const out = new Uint8Array(new ArrayBuffer(length));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
