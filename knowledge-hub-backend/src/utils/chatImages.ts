/**
 * Pictures Athena generates in a chat reply. Each travels in the reply text as one line,
 * `![Title](/api/images/<id>/file)`, so it is saved with the message and she sees it in history.
 * The chat shows that line as the picture itself; the address is the authenticated image route, not a public link.
 */
export interface ChatImage { id: string; title: string }

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const imageLines = (): RegExp => new RegExp(`^[ \\t]*!\\[([^\\]\\n]*)\\]\\(/api/images/(${ID})/file\\)[ \\t]*$`, 'gim');

export function chatImageLine(image: ChatImage): string {
  const title = image.title.replace(/[[\]()\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Image';
  return `![${title}](/api/images/${image.id}/file)`;
}

/** Separates the pictures from the reply text; anything that is not exactly a picture line stays in the text. */
export function splitChatImages(content: string): { text: string; images: ChatImage[] } {
  const images: ChatImage[] = [];
  const remaining = content.replace(imageLines(), (_line, title: string, id: string) => {
    if (!images.some(image => image.id === id.toLowerCase())) images.push({ id: id.toLowerCase(), title: title.trim() || 'Image' });
    return '';
  });
  return { text: images.length > 0 ? remaining.replace(/\n{3,}/g, '\n\n').trim() : content, images };
}

/** Puts each picture made this turn under the reply once, whatever the model wrote about it. */
export function appendChatImages(reply: string, images: readonly ChatImage[]): string {
  if (images.length === 0) return reply;
  const made = new Set(images.map(image => image.id.toLowerCase()));
  const text = reply.replace(imageLines(), (line, _title: string, id: string) => made.has(id.toLowerCase()) ? '' : line)
    .replace(/\n{3,}/g, '\n\n').trim();
  return [text, ...images.map(chatImageLine)].filter(part => part !== '').join('\n\n');
}
