/**
 * Whether a message asks for something to look at. Used only to have the right schemas ready and to word the
 * runtime guidance; Athena still decides from the meaning of the request what, if anything, to make.
 */
const VIEWING_MARKER = /^\[Viewing [^\]\n]*\]\s*/;
const PICTURE = /\b(?:images?|pictures?|infographics?|illustrations?|posters?|artwork)\b/i;
const DIAGRAM = /\b(?:diagrams?|flow\s*-?charts?|swim\s*-?lanes?|process\s+(?:map|flow)s?|visuali[sz]e|visuali[sz]ation|draw|sketch)\b/i;

export function visualRequest(message: string): { picture: boolean; diagram: boolean } {
  // "[Viewing image: …]" only says a screenshot is attached; it is not a request for a picture.
  const text = message.replace(VIEWING_MARKER, '');
  return { picture: PICTURE.test(text), diagram: DIAGRAM.test(text) };
}

/** Runtime guidance for visual requests, worded for the tools this turn actually permits. */
export function visualGuidance(permitted: { ariadne: boolean; createDiagram: boolean; createImage: boolean }): string {
  const diagram = permitted.ariadne
    ? 'an editable diagram on the canvas, by handing off to Ariadne'
    : permitted.createDiagram ? 'an editable diagram on the canvas, with create_diagram' : null;
  if (diagram === null && !permitted.createImage) {
    return 'Visual requests: drawing and picture tools are not permitted in this turn. If the user asks for a diagram or picture, say that plainly; do not substitute a description or text art.';
  }
  return [
    'Visual requests: when the user asks you to visualise, draw, sketch, draft or show a diagram, flow, process map or picture, the deliverable is the visual itself.',
    'Never answer with a description of what it would look like, a layout in words, or text art (boxes and arrows built from characters, in or out of a code block): the user cannot use that, and it is not a diagram.',
    diagram !== null ? `The default is ${diagram}.` : 'Diagram drawing is not permitted in this turn; say so plainly if the user asks for one.',
    permitted.createImage
      ? 'Generate a picture with create_image only when the user asks for an image, picture, infographic, illustration or poster, or says the user wants it as an image.'
      : 'Picture generation is not permitted in this turn; say so plainly if the user asks for one.',
    'A request tagged as a draft is still a request for the visual, not for prose about it.',
    'When details are unsettled, make a first version from what the user has said, state your assumptions in a sentence or two, and let them correct it. Ask first only when you cannot tell what the visual is of.',
    'Describe a layout in words only when the user asks for a description or an outline.',
    'A line in an earlier reply of the form ![Title](/api/images/<id>/file) is a picture you generated and the user can see; read_image with that id tells you what it shows.',
  ].join(' ');
}
