
const ERROR_CONTEXT_CHARS = 40;
/**
 * Freeform slides are drawn by Ariadne as one SVG each. The markup is model output, so it is accepted only when every
 * tag, attribute and reference is on this allowlist: no script, event handlers, external links, embedded HTML or
 * external resources. Kept dependency-free so the backend, web and Desktop apply the same rule: the same file lives in
 * knowledge-hub-backend/src/utils and athena-desktop/src, and the Desktop renderer re-checks the parsed DOM before drawing.
 */
export const FREEFORM_SVG_LIMIT = 60_000;
export const FREEFORM_VIEWBOX = '0 0 1600 900';

export const FREEFORM_SVG_TAGS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan',
  'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'filter', 'marker', 'symbol', 'use',
  'fegaussianblur', 'feoffset', 'feblend', 'fecolormatrix', 'fecomposite', 'feflood', 'femerge', 'femergenode', 'fedropshadow',
]);

export const FREEFORM_SVG_ATTRIBUTES = new Set([
  'xmlns', 'viewbox', 'preserveaspectratio', 'id', 'class', 'transform', 'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r',
  'rx', 'ry', 'fx', 'fy', 'width', 'height', 'points', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
  'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'word-spacing', 'text-anchor',
  'dominant-baseline', 'alignment-baseline', 'dx', 'dy', 'rotate', 'textlength', 'lengthadjust', 'offset', 'stop-color',
  'stop-opacity', 'gradientunits', 'gradienttransform', 'spreadmethod', 'patternunits', 'patterncontentunits',
  'patterntransform', 'clip-path', 'clip-rule', 'clippathunits', 'mask', 'maskunits', 'maskcontentunits', 'filter',
  'filterunits', 'primitiveunits', 'in', 'in2', 'result', 'stddeviation', 'mode', 'operator', 'k1', 'k2', 'k3', 'k4', 'type',
  'values', 'flood-color', 'flood-opacity', 'marker-start', 'marker-mid', 'marker-end', 'markerwidth', 'markerheight',
  'markerunits', 'refx', 'refy', 'orient', 'href', 'xlink:href', 'xmlns:xlink', 'role', 'aria-label', 'aria-hidden',
  'data-reveal', 'data-focus', 'visibility', 'display', 'pathlength',
]);

const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[A-Za-z_:][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
const ATTRIBUTE = /\s+([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/g;
const ENTITY = /&(?!(?:amp|lt|gt|quot|apos|#\d{1,6}|#x[\da-f]{1,6});)/i;
/** Only references to elements inside the same drawing, e.g. fill="url(#glow)". */
const URL_REFERENCE = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
const MAX_REVEAL = 6;

function referencesOutside(value: string): boolean {
  for (const [, , target] of value.matchAll(URL_REFERENCE)) if (!/^#[\w-]+$/.test(target ?? '')) return true;
  return /javascript:|data:|expression\(|@import/i.test(value);
}

/** Returns the SVG unchanged when it is safe and well formed, otherwise throws a reason Ariadne can correct. */
export function parseFreeformSvg(value: unknown, reveals: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('A Freeform scene needs its "svg" drawing.');
  if (value.length > FREEFORM_SVG_LIMIT) throw new Error(`The Freeform drawing is ${value.length} characters; keep it under ${FREEFORM_SVG_LIMIT}.`);
  const svg = value.trim();
  if (/<!|<\?|\]\]>/.test(svg)) throw new Error('The Freeform drawing must not contain comments, doctype, CDATA or processing instructions.');
  const stack: string[] = [];
  let index = 0;
  let roots = 0;
  let viewBox = '';
  while (index < svg.length) {
    const open = svg.indexOf('<', index);
    const between = svg.slice(index, open < 0 ? svg.length : open);
    if (between.includes('>') || ENTITY.test(between)) throw new Error('The Freeform drawing has stray markup or an unsupported entity in its text.');
    if (between.trim() && !stack.length) throw new Error('The Freeform drawing must be a single <svg> element.');
    if (open < 0) break;
    TAG.lastIndex = open;
    const match = TAG.exec(svg);
    if (!match) throw new Error(`The Freeform drawing has malformed markup near "${svg.slice(open, open + ERROR_CONTEXT_CHARS)}".`);
    const [, closing, rawName = '', attributes = '', selfClosing] = match;
    const name = rawName.toLowerCase();
    if (!FREEFORM_SVG_TAGS.has(name)) throw new Error(`The Freeform drawing uses <${rawName}>, which is not allowed. Use plain SVG shapes, text, gradients and filters.`);
    if (closing) {
      if (attributes.trim() || selfClosing || stack.pop() !== name) throw new Error(`The Freeform drawing closes </${rawName}> out of order.`);
    } else {
      if (!stack.length) {
        if (name !== 'svg' || roots++) throw new Error('The Freeform drawing must be a single <svg> element.');
      }
      for (const attribute of attributes.matchAll(ATTRIBUTE)) {
        const key = (attribute[1] ?? '').toLowerCase();
        const [, , doubleQuoted, singleQuoted] = attribute;
        const content = doubleQuoted ?? singleQuoted ?? '';
        if (!FREEFORM_SVG_ATTRIBUTES.has(key)) throw new Error(`The Freeform drawing uses the attribute "${attribute[1]}", which is not allowed (no event handlers, style or external references).`);
        if (ENTITY.test(content)) throw new Error('The Freeform drawing has an unsupported entity in an attribute.');
        if ((key === 'href' || key === 'xlink:href') && !/^#[\w-]+$/.test(content)) throw new Error('Freeform links may only point to an element inside the same drawing (href="#id").');
        if (key === 'xmlns' && content !== 'http://www.w3.org/2000/svg') throw new Error('The Freeform drawing must use the SVG namespace.');
        if (key === 'xmlns:xlink' && content !== 'http://www.w3.org/1999/xlink') throw new Error('Invalid xlink namespace.');
        if (key !== 'xmlns' && key !== 'xmlns:xlink' && referencesOutside(content)) throw new Error('The Freeform drawing may only reference its own elements (url(#id)).');
        if (key === 'data-reveal') {
          const reveal = Number(content);
          if (!Number.isInteger(reveal) || reveal < 0 || reveal > Math.min(reveals, MAX_REVEAL)) {
            throw new Error(`data-reveal="${content}" must be a whole number from 0 to ${Math.min(reveals, MAX_REVEAL)}: the number of the scene item whose cue shows it.`);
          }
        }
        if (name === 'svg' && stack.length === 0 && key === 'viewbox') viewBox = content.trim().replace(/\s+/g, ' ');
      }
      if (!selfClosing) stack.push(name);
    }
    index = TAG.lastIndex;
  }
  if (stack.length || roots !== 1) throw new Error('The Freeform drawing must be one complete <svg> element.');
  if (viewBox !== FREEFORM_VIEWBOX) throw new Error(`The Freeform drawing must set viewBox="${FREEFORM_VIEWBOX}" (the 16:9 slide).`);
  return svg;
}

/** Visible words of a Freeform drawing, for Athena and the spoken-coverage checks. */
export function freeformSvgText(svg: string): string {
  return svg.replace(/<title>[\s\S]*?<\/title>|<desc>[\s\S]*?<\/desc>/gi, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}
