/** Size of a library icon shape with its caption, matching the editor's image shapes. No service imports. */
export const ICON_SIZE = 64;
const ICON_PAD = 8;
const CAPTION_FONT = 16;
const MAX_CAPTION_WIDTH = 200;
/** Average character width as a share of the font size, plus side padding, as the editor estimates it. */
const CHAR_WIDTH = 0.56;
const CAPTION_SIDE_PAD = 16;
const CAPTION_LINE_HEIGHT = 1.3;
const CAPTION_GAP = 10;

export function iconShapeSize(caption: string): { width: number; height: number } {
  const captionWidth = caption === '' ? 0 : Math.min(MAX_CAPTION_WIDTH, Math.ceil(caption.length * CAPTION_FONT * CHAR_WIDTH) + CAPTION_SIDE_PAD);
  return {
    width: Math.max(ICON_SIZE + ICON_PAD, captionWidth),
    height: ICON_SIZE + ICON_PAD + (caption === '' ? 0 : Math.round(CAPTION_FONT * CAPTION_LINE_HEIGHT + CAPTION_GAP)),
  };
}
