/**
 * learning/sessions.ts — starting and preparing learning sessions.
 */
import type { Pool } from 'pg';
import { handOff } from '../agents/engine.js';
import { ValidationError } from '../types/errors.js';
import { createLearningSession, getLearningSession, learningSessionHasAllQuestions } from './store.js';

type PreparationJob = Awaited<ReturnType<typeof handOff>>;

/** Creates (or resumes) the owner's session and queues question writing when it is incomplete. */
export async function startLearningSession(db: Pool, owner: string): Promise<{ id: string }> {
  const session = await createLearningSession(db, owner);
  if (session.status === 'preparing' || !await learningSessionHasAllQuestions(db, session.id)) {
    await handOff(db, { specialist: 'learning-question-writer', subjectId: session.id, requestedBy: 'app' });
    await db.query("UPDATE learning_sessions SET status='preparing',error=NULL WHERE id=$1", [session.id]);
  }
  return { id: session.id };
}

export async function requestLearningPreparation(db: Pool, id: string, owner: string): Promise<PreparationJob> {
  const session = await getLearningSession(db, id, owner);
  if (session.status !== 'ready' || !await learningSessionHasAllQuestions(db, id)) {
    const job = await handOff(db, { specialist: 'learning-question-writer', subjectId: id, requestedBy: 'app' });
    await db.query("UPDATE learning_sessions SET status='preparing',error=NULL WHERE id=$1", [id]);
    return job;
  }
  throw new ValidationError('This learning session is already ready.');
}
