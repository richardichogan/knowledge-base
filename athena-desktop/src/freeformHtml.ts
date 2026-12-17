/**
 * Freeform slides drawn as a small web page: Ariadne's own HTML, CSS and script for one 1920×1080 slide. The page is
 * only ever shown inside a sandboxed frame with no network access (see the renderer in athena-desktop/assets/visuals.js),
 * so this check is the second line of defence: it refuses pages that try to load, link or reach anything outside
 * themselves, and holds every slide to the theme supplied by its renderer. Keep this file identical to
 * athena-desktop/src/freeformHtml.ts.
 */
export const FREEFORM_HTML_LIMIT = 60_000;

const NAMESPACES = /http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml|1998\/Math\/MathML)/g;
const BLOCKED_TAGS = /<\s*(iframe|frame|frameset|object|embed|applet|link|base|form|input|button|textarea|select|a|img|picture|video|audio|source|track|portal|dialog)\b/i;
const META_DIRECTIVE = /<\s*meta\b[^<>]*\bhttp-equiv\b/i;
const OUTSIDE_REFERENCE = /\b(?:https?|wss?|ftp|file|data|blob|javascript|vbscript):|@import\b|url\(\s*["']?(?!#)|["'(=]\s*\/\/[\w.-]/i;
const LINK_ATTRIBUTE = /<[a-zA-Z][^<>]*?\s(?:src|srcset|href|xlink:href|action|formaction|poster|ping|background)\s*=\s*(?:"(?!#)|'(?!#)|(?!["'#]))/i;
const INLINE_HANDLER = /<[a-zA-Z][^<>]*?\son[a-z]+\s*=/i;
const REACHES_OUT = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|Worker|SharedWorker|serviceWorker|RTCPeerConnection|eval|Function|execScript)\b\s*\(|\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource|Worker|SharedWorker|RTCPeerConnection|Function|Image)\b|\bimport\s*\(|\b(?:window|self|globalThis|document)\s*\.\s*(?:open|parent|top|opener|location|cookie|domain|write|writeln)\b|\b(?:parent|top|opener)\s*\.\s*(?:postMessage|location|document|window)\b|\blocation\s*(?:\.|=|\[)|\bpostMessage\s*\(|\b(?:localStorage|sessionStorage|indexedDB|caches|navigator)\b/;
const COLOUR_VALUE = /(?:^|[\s:,'"`])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b(?![\w-])/i;

function parseSlideHtml(value: unknown, theme: 'Freeform' | 'Imagine'): string {
  const label = `${theme} HTML slide`;
  if (typeof value !== 'string' || !value.trim()) throw new Error(`A ${label} needs its "html" page.`);
  if (value.length > FREEFORM_HTML_LIMIT) throw new Error(`The ${label} is ${value.length} characters; keep it under ${FREEFORM_HTML_LIMIT}.`);
  const html = value.replace(NAMESPACES, '');
  if (!/\bwindow\s*\.\s*reveal\s*=/.test(html)) throw new Error(`The ${label} must define window.reveal = function(step){…} so it builds with the script.`);
  const tag = BLOCKED_TAGS.exec(html);
  if (tag) throw new Error(`The ${label} uses <${tag[1]}>, which is not allowed: a slide is one self-contained page with no links, embeds, forms or loaded media.`);
  if (META_DIRECTIVE.test(html)) throw new Error(`The ${label} sets a <meta http-equiv> directive, which is not allowed.`);
  if (OUTSIDE_REFERENCE.test(html) || LINK_ATTRIBUTE.test(html)) throw new Error(`The ${label} refers to something outside itself (a URL, src, href, url() or @import). Draw everything inside the page; fonts and colours come from the theme variables.`);
  if (INLINE_HANDLER.test(html)) throw new Error(`The ${label} uses an inline on… handler. Attach behaviour in its <script> instead.`);
  if (REACHES_OUT.test(html)) throw new Error(`The ${label}'s script reaches outside the slide (network, storage, navigation, the parent page, eval or workers). It may only animate its own page and define window.reveal.`);
  if (COLOUR_VALUE.test(html)) throw new Error(`The ${label} sets a colour value. Use only the theme variables (var(--ground), var(--surface), var(--text), var(--muted), var(--line), var(--accent), var(--glow)), with opacity or color-mix() for tints.`);
  return value;
}

/** A self-contained, sandboxed HTML slide for either supported page theme. */
export function parseFreeformHtml(value: unknown): string { return parseSlideHtml(value, 'Freeform'); }
export function parseImagineHtml(value: unknown): string { return parseSlideHtml(value, 'Imagine'); }

/** Visible words of an HTML slide, for Athena and the readable description of the slide. */
export function freeformHtmlText(html: string): string {
  return html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}
