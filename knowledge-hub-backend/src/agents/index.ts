/** agents/index.ts — registers every specialist and exposes the job engine. */
import './specialists/design.js';
import './specialists/blog.js';
import './specialists/podcast.js';
import './specialists/learning.js';
import './specialists/taskAssistance.js';
import './specialists/chatResearch.js';
import './specialists/documentCompiler.js';
import './specialists/diagram.js';
import './specialists/scriptVisuals.js';
import './specialists/metis.js';
import './specialists/meetingTranscripts.js';
import './specialists/discoverEditorial.js';

export * from './engine.js';
export { getSpecialist, listSpecialists } from './registry.js';
