import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { renderedTextIssue } from '../athena-desktop/assets/visualTextFit.js';

const origin = 'https://slide-review.invalid';
const assets = new URL('../athena-desktop/assets/', import.meta.url);
const files = new Map([
  'visuals.js', 'visuals.css', 'visualGeometry.js', 'visualAssets.js', 'visualVideo.js', 'visualDeck.js', 'visualLibrary.js',
  'visualTextFit.js', 'fonts/bricolage-grotesque-latin-opsz-normal.woff2', 'fonts/dm-sans-latin-opsz-normal.woff2',
].map(name => [`/${name}`, new URL(name, assets)]));
const fonts = [];
for (const [family, face, weight] of [
  ['Sans', 'Light', 300], ['Sans', 'Regular', 400], ['Sans', 'SemiBold', 600], ['Sans', 'Bold', 700], ['Mono', 'Regular', 400],
]) {
  const file = `IBMPlex${family}-${face}.woff2`;
  files.set(`/fonts/${file}`, new URL(`./node_modules/@ibm/plex-${family.toLowerCase()}/fonts/complete/woff2/${file}`, import.meta.url));
  fonts.push(`@font-face{font-family:"IBM Plex ${family}";font-weight:${weight};src:url("/fonts/${file}") format("woff2")}`);
}
const shell = `<!doctype html><html lang="en"><meta charset="utf-8"><link rel="stylesheet" href="/visuals.css">
<style>${fonts.join('')}</style><body><main id="stage"></main><p id="status" hidden></p></body></html>`;

export function validReviewBatch(scenes) {
  return Array.isArray(scenes) && scenes.length > 0 && scenes.length <= 12
    && scenes.every(scene => scene && typeof scene.id === 'string' && scene.id && typeof scene.title === 'string'
      && typeof scene.template === 'string' && Array.isArray(scene.items))
    && new Set(scenes.map(scene => scene.id)).size === scenes.length;
}

// Evaluated inside the review page, against the painted slide rather than the layout name.
async function splitLayoutIssue(layer, { title, subtitle }) {
  const slide = layer.closest('.visual-slide');
  const panel = layer.querySelector('.deck-split-panel');
  const photo = panel?.querySelector('img');
  if (!photo?.getAttribute('src')) return 'The split slide is missing its library picture.';
  try { await photo.decode(); } catch (error) {
    if (error.name !== 'EncodingError') throw error;
    return 'The split slide library picture could not be decoded.';
  }
  const frame = slide.getBoundingClientRect();
  const middle = frame.left + frame.width / 2;
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const fillsHalf = rect => Math.abs(rect.left - middle) <= 1 && Math.abs(rect.right - frame.right) <= 1
    && Math.abs(rect.top - frame.top) <= 1 && Math.abs(rect.bottom - frame.bottom) <= 1;
  const style = getComputedStyle(photo);
  const inset = ['top', 'right', 'bottom', 'left'].some(edge => parseFloat(style.getPropertyValue(`padding-${edge}`))
    + parseFloat(style.getPropertyValue(`border-${edge}-width`)) > 1);
  if (!visible(photo) || inset || style.objectFit !== 'cover' || ![panel, photo].every(el => fillsHalf(el.getBoundingClientRect()))) {
    return 'The split picture must fill the entire right half from the midpoint to all three outer edges, cropped without stretching.';
  }

  const header = layer.querySelector('.slide-header');
  const heading = header?.querySelector('.slide-title');
  const subheading = header?.querySelector('.slide-subtitle');
  const copy = layer.querySelector('.deck--split .deck__fit');
  if (!copy || !heading || heading.textContent !== title || (subheading?.textContent ?? '') !== (subtitle ?? '')) {
    return 'The split slide must show its complete saved heading and supporting copy.';
  }
  if ([heading, subheading].some(el => el && getComputedStyle(el).webkitLineClamp !== 'none')) {
    return 'The split heading and subtitle must wrap without a line limit.';
  }
  const footerTop = slide.querySelector('.slide-footer:not([hidden])')?.getBoundingClientRect().top ?? frame.bottom;
  const range = layer.ownerDocument.createRange();
  let previousBottom = frame.top;
  for (const block of [...header.children, ...copy.children]) {
    if (!block.textContent.trim()) continue;
    range.selectNodeContents(block);
    const boxes = [block.getBoundingClientRect(), range.getBoundingClientRect()];
    if (!visible(block) || boxes.some(box => !box.width || !box.height || box.left < frame.left - 1 || box.right > middle + 1
      || box.top < previousBottom - 1 || box.bottom > footerTop + 1)) {
      return 'The split heading and supporting copy must fit in the left half without overlapping each other, the photo or the footer.';
    }
    previousBottom = Math.max(...boxes.map(box => box.bottom));
  }
  return null;
}

/** One offline, locked-down browser for this section only. The API key and note source never enter the page. */
export async function reviewSlideFit(scenes, cancel) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(45_000)]);
  signal.throwIfAborted();
  const resources = new Map(await Promise.all(Array.from(files, async ([name, file]) => [name, await readFile(file)])));
  const browser = await chromium.launch({ chromiumSandbox: false, timeout: 15_000, args: ['--disable-dev-shm-usage'] });
  const stop = () => { void browser.close().catch(error => console.warn('[Slide fit] Browser shutdown failed:', error.message)); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1,
      reducedMotion: 'reduce', offline: true, serviceWorkers: 'block', acceptDownloads: false });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET' || url.origin !== origin || request.frame() !== page.mainFrame()) return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: shell, headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'self' data:; connect-src 'self'; frame-src about:; base-uri 'none'; form-action 'none'",
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      } });
      const body = resources.get(url.pathname);
      if (!body) return route.abort();
      const contentType = url.pathname.endsWith('.js') ? 'text/javascript' : url.pathname.endsWith('.css') ? 'text/css' : 'font/woff2';
      return route.fulfill({ contentType, body });
    });
    await page.goto(`${origin}/`);
    const draw = await page.evaluateHandle(async () => {
      const { createVisualRenderer } = await import('./visuals.js');
      return createVisualRenderer(document.getElementById('stage'), document.getElementById('status'), document.body);
    });
    const slides = [];
    for (const [index, scene] of scenes.entries()) {
      signal.throwIfAborted();
      const buildSteps = scene.html ? Array.from({ length: scene.items.length + 1 }, (_, step) => step) : [scene.items.length];
      let issue = null;
      for (const revealed of buildSteps) {
        await draw.evaluate((render, packet) => render(packet), { scene, revealed, animate: false,
          page: index + 1, total: scenes.length, presentationTitle: '', error: null });
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(resolve));
          const slide = document.querySelector('.visual-slide');
          if (slide?.clientWidth !== 1600 || slide.clientHeight !== 900 || [...document.fonts].some(font => font.status === 'error')) {
            throw new Error('The review artboard or its fonts did not load.');
          }
        });
        const layer = page.locator('.slide-layer:not(.slide-layer--leaving)');
        issue = await layer.evaluate(el => {
          const deck = el.querySelector('.deck');
          if (deck?.dataset.fitIssue) return deck.dataset.fitIssue;
          if (deck?.classList.contains('deck--stages')) {
            for (const selector of ['.deck-stage__head .deck-kicker', '.deck-stage__title', '.deck-stage__card']) {
              const boxes = Array.from(deck.querySelectorAll(selector), item => item.getBoundingClientRect());
              if (boxes.some(box => Math.abs(box.top - boxes[0].top) > 1
                || (selector === '.deck-stage__card' && Math.abs(box.bottom - boxes[0].bottom) > 1))) {
                return 'The step labels, titles and cards must each start on a shared row, with the arrows centred between the cards.';
              }
            }
          }
          return null;
        });
        if (!issue && scene.composition?.deck?.layout === 'split') {
          issue = await layer.evaluate(splitLayoutIssue, { title: scene.title, subtitle: scene.subtitle });
        }
        if (!issue && scene.html) {
          if (scene.theme === 'imagine') issue = await layer.evaluate(renderedTextIssue);
          const selector = scene.theme === 'imagine' ? '.imagine-html-page > iframe' : '.freeform--page > iframe';
          const element = await layer.locator(selector).elementHandle();
          const frame = await element?.contentFrame();
          if (!frame) throw new Error('The HTML slide frame did not load.');
          await frame.waitForFunction(() => typeof window.reveal === 'function');
          const scriptIssue = await frame.evaluate(async step => {
            try {
              window.reveal(step);
              await document.fonts.ready;
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              return null;
            } catch (error) {
              return `The slide script failed at build step ${step}: ${error instanceof Error ? error.message : String(error)}`;
            }
          }, revealed);
          if (scriptIssue) issue = scriptIssue;
          if (!issue) {
            const hasPresenter = !!scene.presenterLayout && scene.template !== 'close' && !scene.composition?.deck;
            const safeArea = scene.theme === 'imagine' ? {
              left: 96, right: 1824, top: 300, bottom: 1010,
              avoid: hasPresenter ? [{ left: 1306, top: 668, right: 1824, bottom: 960 }] : [],
            } : null;
            issue = await frame.locator('body').evaluate(renderedTextIssue, { safeArea, allowEmpty: revealed < scene.items.length });
          }
        } else if (!issue) {
          issue = await layer.evaluate(renderedTextIssue);
        }
        if (issue) {
          slides.push({ id: scene.id, issue: scene.html ? `At build step ${revealed}: ${issue}` : issue });
          break;
        }
      }
      if (!issue) slides.push({ id: scene.id, issue: null });
    }
    return { version: 1, slides };
  } finally {
    signal.removeEventListener('abort', stop);
    await browser.close();
  }
}
