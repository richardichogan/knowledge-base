import { registerSpecialist } from '../registry.js';
import { prepareDiagramInput, resolveDiagramSubject, runDiagramDesigner } from '../../services/diagramCandidates.js';

registerSpecialist({
  id: 'daedalus',
  name: 'Ariadne — Diagram designer',
  description: 'Creates a separate editable diagram candidate from the current diagram, the conversation and supplied reference screenshots. Studies the diagrams the user has tagged Exemplar (their own best work, in any workstream) and draws in one of their three looks (process cards, agentic steps or architecture panels), chosen by subject; the result names the look and the exemplars it followed, and anything in a reference image it could not read. Asked to replicate a reference image, it reproduces every box, group and position in that look. Apart from a diagram the request points at, only those tagged diagrams teach it the user\'s style: to add or remove an exemplar, set the Exemplar tag on a diagram. Original diagrams are never overwritten by generation. Use subjectId for the existing diagram, or new:<chat-session-UUID> for a new diagram. Pass the current diagram revision and any reference diagram/screen IDs. Use for drawing, redrawing, matching an image and substantial layout changes; ordinary small edits can stay with Athena.',
  subjectType: 'diagram',
  resolveSubject: resolveDiagramSubject,
  parseInput: prepareDiagramInput,
  requestIdentity: ({ conversationSnapshot: _snapshot, ...input }) => input,
  run: runDiagramDesigner,
});
