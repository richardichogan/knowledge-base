/** Playwright serialises this function with a single options argument into the isolated slide frame. */
export function renderedTextIssue(root, options = {}) {
  const { checkFrame = true, safeArea, allowEmpty = false } = options;
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const frame = root.getBoundingClientRect();
  if (!frame.width || !frame.height) return 'The slide has no measurable frame.';
  const scale = root.offsetWidth ? frame.width / root.offsetWidth : 1;
  const tolerance = 1.5 * scale;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const words = new Intl.Segmenter(doc.documentElement.lang || 'en', { granularity: 'word' });
  let measured = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.textContent.trim() || !parent || parent.closest('script, style, title, desc, defs, noscript')
      || (parent instanceof SVGElement && !parent.closest('text'))) continue;
    if (checkFrame && !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const vertical = view.getComputedStyle(parent).writingMode.startsWith('vertical');
    const bounds = [];
    let textBox = true;
    for (let el = parent; el && el !== root; el = el.parentElement) {
      if (el instanceof SVGElement) continue;
      const style = view.getComputedStyle(el);
      if (style.display === 'contents' || style.display === 'inline') continue;
      const shape = el.matches('.deck-card, .deck-icons__item, .deck-figure, .deck-panel, .visual-node--panel, .visual-node--block');
      const x = shape || (textBox && !vertical) || (checkFrame && style.overflowX !== 'visible');
      const y = shape || (textBox && vertical) || (checkFrame && style.overflowY !== 'visible');
      if (x || y) bounds.push({ rect: el.getBoundingClientRect(), x, y, lineHeight: textBox ? parseFloat(style.lineHeight) || 0 : 0 });
      textBox = false;
    }
    if (checkFrame) bounds.push({ rect: frame, x: true, y: true });
    for (const part of words.segment(node.textContent)) {
      if (!part.isWordLike) continue;
      range.setStart(node, part.index);
      range.setEnd(node, part.index + part.segment.length);
      const rects = Array.from(range.getClientRects()).filter(rect => rect.width && rect.height);
      const first = rects[0];
      if (!first) continue;
      measured = true;
      if (safeArea && rects.some(rect => rect.left < safeArea.left - tolerance || rect.right > safeArea.right + tolerance
        || rect.top < safeArea.top - tolerance || rect.bottom > safeArea.bottom + tolerance)) {
        return `The word "${part.segment}" lies outside the Imagine content area reserved by the slide master.`;
      }
      if (safeArea?.avoid?.some(area => rects.some(rect => rect.left < area.right && rect.right > area.left
        && rect.top < area.bottom && rect.bottom > area.top))) {
        return `The word "${part.segment}" enters the presenter-video safe area.`;
      }
      if (rects.some(rect => Math.abs(vertical ? rect.left - first.left : rect.top - first.top) > tolerance)) {
        return `The word "${part.segment}" breaks across lines.`;
      }
      // A word's rect is the font's content area, which overhangs a tighter line-height; the letters still sit inside the line.
      const leading = (rect, box) => Math.max(0, (rect.height - box.lineHeight * scale) / 2);
      if (rects.some(rect => bounds.some(box =>
        (box.x && (rect.left < box.rect.left - tolerance || rect.right > box.rect.right + tolerance))
        || (box.y && (rect.top < box.rect.top - tolerance - leading(rect, box) || rect.bottom > box.rect.bottom + tolerance + leading(rect, box)))))) {
        return `The word "${part.segment}" does not fit inside its box.`;
      }
    }
  }
  if (checkFrame && !measured && !allowEmpty) return 'No visible HTML or SVG words could be measured; the slide labels were not verified.';
  return null;
}
