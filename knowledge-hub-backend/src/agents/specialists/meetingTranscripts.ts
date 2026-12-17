import { registerSpecialist } from '../registry.js';
import { NotFoundError, ValidationError } from '../../types/errors.js';
import {
  getStagedTranscript, importTranscriptNote, meetingTranscriptSpecialist, parseTranscriptImportInput, recordTranscriptFailure,
  resolveTranscriptImport, transcriptNoteUrl,
} from '../../services/meetingTranscripts.js';

registerSpecialist({
  id: meetingTranscriptSpecialist.id,
  name: 'Mnemosyne — Meeting Scribe',
  description: 'Turns a Teams meeting transcript from the Daily Insights folder into one Think meeting note: an AI summary (decisions, actions, who said what) above the full transcript, with attendees linked to People and the project and tags inferred from the content. An existing meeting note is never overwritten.',
  subjectType: meetingTranscriptSpecialist.subjectType,
  resolveSubject: resolveTranscriptImport,
  parseInput: parseTranscriptImportInput,
  run: async context => {
    const importId = context.input['importId'];
    if (typeof importId !== 'string') throw new ValidationError('A staged meeting transcript is required.');
    const staged = await getStagedTranscript(context.db, importId);
    if (!staged) throw new NotFoundError('Meeting transcript import');
    try {
      const result = await importTranscriptNote(context.db, staged, context.signal, context.progress);
      return {
        data: { ...result, filename: staged.filename, url: transcriptNoteUrl(result.noteId) },
        summary: result.created ? `Meeting note created: ${result.title}.` : `${result.title} already had a meeting note, so nothing was changed.`,
      };
    } catch (error) {
      await recordTranscriptFailure(context.db, staged.id, error);
      throw error;
    }
  },
});
