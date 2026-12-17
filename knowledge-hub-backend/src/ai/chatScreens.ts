/**
 * ai/chatScreens.ts — screenshots kept with a chat (the Screens panel).
 * Each is stored privately in blob storage, read once (the read is reused in
 * later turns), can be placed in an ordered journey, and can carry a
 * marked-up copy with a note. Reviews send the images themselves to the
 * vision model (journey review, or a close look at the marked areas).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';
import { env } from '../config/env.js';
import type { ContainerClient } from '@azure/storage-blob';
import { getAthenaStorage } from '../services/athenaStorage.js';
import { analyzeImageWithVision, reviewScreensWithVision, type ScreenImage } from '../services/visionAnalyzer.js';

const CONTAINER = 'chat-screens';

export interface ChatScreen {
  id: string;
  sessionId: string;
  name: string;
  contentType: string;
  position: number;
  inJourney: boolean;
  hasReading: boolean;
  annotated: boolean;
  annotationNote: string | null;
  createdAt: string;
}

interface ScreenRow {
  id: string;
  session_id: string;
  blob_name: string;
  content_type: string;
  name: string;
  position: number;
  in_journey: boolean;
  reading: string | null;
  annotated_blob_name: string | null;
  annotation_note: string | null;
  created_at: Date;
}

function toScreen(r: ScreenRow): ChatScreen {
  return {
    id: r.id, sessionId: r.session_id, name: r.name, contentType: r.content_type, position: r.position,
    inJourney: r.in_journey, hasReading: (r.reading ?? '') !== '', annotated: r.annotated_blob_name !== null,
    annotationNote: r.annotation_note, createdAt: r.created_at.toISOString(),
  };
}

const COLUMNS = `id::text, session_id::text, blob_name, content_type, name, position, in_journey, reading,
                 annotated_blob_name, annotation_note, created_at`;

let containerPromise: Promise<ContainerClient> | null = null;

function container(): Promise<ContainerClient> {
  containerPromise ??= (async () => {
    const { service } = getAthenaStorage();
    const client = service.getContainerClient(CONTAINER);
    await client.createIfNotExists(); // private: no public access
    return client;
  })().catch((err: unknown) => { containerPromise = null; throw err; });
  return containerPromise;
}

// Local development without Athena storage keeps screenshots on disk instead
// of failing every paste. Production always requires blob storage.
const LOCAL_DIR = path.resolve(process.cwd(), '.local-storage', CONTAINER);

function useLocalDisk(): boolean {
  return !env.isProduction && (!env.ATHENA_STORAGE_ACCOUNT_NAME?.trim() || !env.ATHENA_STORAGE_ACCOUNT_KEY?.trim());
}

function localPath(name: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(name)) throw new Error('Invalid screen blob name');
  return path.join(LOCAL_DIR, name);
}

async function uploadBlob(buffer: Buffer, contentType: string): Promise<string> {
  const name = randomUUID();
  if (useLocalDisk()) {
    await mkdir(LOCAL_DIR, { recursive: true });
    await writeFile(localPath(name), buffer);
    return name;
  }
  await (await container()).getBlockBlobClient(name).uploadData(buffer, { blobHTTPHeaders: { blobContentType: contentType } });
  return name;
}

export async function downloadBlob(name: string): Promise<Buffer> {
  if (useLocalDisk()) return readFile(localPath(name));
  return (await container()).getBlockBlobClient(name).downloadToBuffer();
}

async function deleteBlobs(names: Array<string | null>): Promise<void> {
  const present = names.filter((n): n is string => n !== null);
  if (useLocalDisk()) {
    await Promise.all(present.map((n) => rm(localPath(n), { force: true }).catch(() => undefined)));
    return;
  }
  const client = await container();
  await Promise.all(present.map((n) => client.getBlockBlobClient(n).deleteIfExists().catch(() => undefined)));
}

async function getRow(db: Pool, id: string): Promise<ScreenRow | null> {
  const { rows } = await db.query<ScreenRow>(`SELECT ${COLUMNS} FROM chat_screens WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * Stores a screenshot in a chat and reads it in detail (the reasoning model,
 * every visible word; any persona). Returns the screen and its read.
 */
export async function addScreen(
  db: Pool,
  sessionId: string,
  input: { buffer: Buffer; contentType: string; name: string; persona?: string | undefined; question?: string | undefined },
): Promise<{ screen: ChatScreen; reading: string }> {
  const blobName = await uploadBlob(input.buffer, input.contentType);
  const reading = await analyzeImageWithVision(input.buffer, input.contentType, input.question, { designReview: true });
  await db.query(`INSERT INTO ai_chat_sessions (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [sessionId]);
  const { rows } = await db.query<ScreenRow>(
    `INSERT INTO chat_screens (session_id, blob_name, content_type, name, position, reading)
     VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(position), 0) + 1 FROM chat_screens WHERE session_id = $1), $5)
     RETURNING ${COLUMNS}`,
    [sessionId, blobName, input.contentType, input.name.trim() || 'Screen', reading],
  );
  return { screen: toScreen(rows[0]!), reading };
}

export async function listScreens(db: Pool, sessionId: string): Promise<ChatScreen[]> {
  const { rows } = await db.query<ScreenRow>(`SELECT ${COLUMNS} FROM chat_screens WHERE session_id = $1 ORDER BY position, created_at`, [sessionId]);
  return rows.map(toScreen);
}

/** The image (or its marked-up copy) for display. */
export async function getScreenImage(db: Pool, id: string, annotated: boolean): Promise<{ buffer: Buffer; contentType: string } | null> {
  const row = await getRow(db, id);
  if (row === null) return null;
  if (annotated && row.annotated_blob_name !== null) return { buffer: await downloadBlob(row.annotated_blob_name), contentType: 'image/png' };
  return { buffer: await downloadBlob(row.blob_name), contentType: row.content_type };
}

export async function updateScreen(db: Pool, id: string, patch: { name?: string | undefined; inJourney?: boolean | undefined }): Promise<void> {
  await db.query(
    `UPDATE chat_screens SET name = COALESCE($2, name), in_journey = COALESCE($3, in_journey) WHERE id = $1`,
    [id, patch.name?.trim() || null, patch.inJourney ?? null],
  );
}

/** Sets the journey order: ids in the order given. */
export async function reorderScreens(db: Pool, sessionId: string, ids: string[]): Promise<void> {
  await db.query(
    `UPDATE chat_screens s SET position = o.ord
     FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, ord)
     WHERE s.id = o.id AND s.session_id = $1`,
    [sessionId, ids],
  );
}

/** Saves a marked-up copy (PNG with the boxes drawn on) and the note about it. */
export async function setAnnotation(db: Pool, id: string, png: Buffer, note: string): Promise<void> {
  const row = await getRow(db, id);
  if (row === null) throw new Error('Screen not found');
  const name = await uploadBlob(png, 'image/png');
  await db.query(`UPDATE chat_screens SET annotated_blob_name = $2, annotation_note = $3 WHERE id = $1`, [id, name, note.trim() || null]);
  await deleteBlobs([row.annotated_blob_name]);
}

export async function clearAnnotation(db: Pool, id: string): Promise<void> {
  const row = await getRow(db, id);
  if (row === null) return;
  await db.query(`UPDATE chat_screens SET annotated_blob_name = NULL, annotation_note = NULL WHERE id = $1`, [id]);
  await deleteBlobs([row.annotated_blob_name]);
}

export async function deleteScreen(db: Pool, id: string): Promise<void> {
  const row = await getRow(db, id);
  if (row === null) return;
  await db.query(`DELETE FROM chat_screens WHERE id = $1`, [id]);
  await deleteBlobs([row.blob_name, row.annotated_blob_name]);
}

/** Removes a chat's images from storage (call before deleting the chat; rows cascade). */
export async function deleteSessionScreenBlobs(db: Pool, sessionId: string): Promise<void> {
  const { rows } = await db.query<{ blob_name: string; annotated_blob_name: string | null }>(
    `SELECT blob_name, annotated_blob_name FROM chat_screens WHERE session_id = $1`,
    [sessionId],
  );
  if (rows.length === 0) return;
  await deleteBlobs(rows.flatMap((r) => [r.blob_name, r.annotated_blob_name]));
}

const SCREENS_BLOCK_BUDGET = 12_000;

/** The chat's screens for Athena's context: names, journey order, notes and (trimmed) reads. */
export async function buildScreensBlock(db: Pool, sessionId: string): Promise<string> {
  const { rows } = await db.query<ScreenRow>(`SELECT ${COLUMNS} FROM chat_screens WHERE session_id = $1 ORDER BY position, created_at`, [sessionId]);
  if (rows.length === 0) return '';
  const per = Math.max(600, Math.floor(SCREENS_BLOCK_BUDGET / rows.length));
  const journey = rows.filter((r) => r.in_journey).map((r) => r.name);
  return [
    '## Screens in this chat (the Screens panel — screenshots kept with this chat, read once)',
    'When a screen\'s picture is attached to the user\'s message, judge layout and visual design from the picture itself, not only from these reads.',
    journey.length > 1 ? `Journey order: ${journey.join(' → ')}. The user can run "Review this journey" to have them looked at together.` : '',
    ...rows.map((r, i) => {
      const reading = (r.reading ?? '').trim();
      return [
        `### ${(i + 1).toString()}. ${r.name} (screenId: ${r.id})${r.in_journey ? '' : ' (not in the journey)'}`,
        r.annotation_note !== null ? `The user marked areas on it: ${r.annotation_note}` : '',
        reading.length > per ? `${reading.slice(0, per)}…` : reading,
      ].filter(Boolean).join('\n');
    }),
  ].filter(Boolean).join('\n\n');
}

/**
 * Looks at screens together with the vision model: the whole journey (in
 * order, marked-up copies where present), or a close look at the given
 * screens' marked areas. Returns the review text and a short title.
 */
export async function reviewScreens(
  db: Pool,
  sessionId: string,
  mode: 'journey' | 'focus',
  screenIds: string[] | undefined,
  question: string,
): Promise<{ title: string; review: string } | null> {
  const { rows } = await db.query<ScreenRow>(`SELECT ${COLUMNS} FROM chat_screens WHERE session_id = $1 ORDER BY position, created_at`, [sessionId]);
  const chosen = mode === 'journey'
    ? rows.filter((r) => r.in_journey)
    : rows.filter((r) => screenIds?.includes(r.id) === true);
  if (chosen.length === 0) return null;
  const images: ScreenImage[] = await Promise.all(chosen.map(async (r) => ({
    buffer: await downloadBlob(r.annotated_blob_name ?? r.blob_name),
    mimeType: r.annotated_blob_name !== null ? 'image/png' : r.content_type,
    label: r.name,
    note: r.annotation_note ?? undefined,
  })));
  const review = await reviewScreensWithVision(images, mode, question);
  const title = mode === 'journey' ? `Journey: ${chosen.map((r) => r.name).join(' → ')}` : `Marked areas on ${chosen.map((r) => r.name).join(', ')}`;
  if (review !== '') return { title, review };
  // Vision step unavailable: fall back to the stored reads.
  return {
    title,
    review: chosen.map((r, i) => `Screen ${(i + 1).toString()}: ${r.name}${r.annotation_note !== null ? ` (the user's note: ${r.annotation_note})` : ''}\n${r.reading ?? ''}`).join('\n\n'),
  };
}

/** Words that mean the question is about how a screen looks or is laid out. */
const VISUAL_QUESTION = /\b(layout|looks?|looking|design|visual(ly)?|ui|ux|screens?|screenshot|page|spacing|spaced|align(ed|ment)?|clutter(ed)?|busy|crowded|hierarchy|colou?rs?|fonts?|typography|contrast|white ?space|density|dense|icons?|buttons?|cards?|wireframe|mock-?up|prototype|readab(le|ility)|accessib(le|ility)|prominen(t|ce)|emphasis|polish)\b/i;
/** A screenshot added this recently is the one the user's message is about. */
const JUST_ADDED_MS = 3 * 60_000;
const MAX_SHOWN = 2;

/**
 * The screenshots to show the chat model with this message, so it judges
 * layout and visual design from the pictures rather than only their reads:
 * screens the user names, else the latest one when it was just added or the
 * question is about how something looks. Marked-up copies are preferred.
 */
export async function screensToShow(db: Pool, sessionId: string, message: string): Promise<Array<{ label: string; url: string }>> {
  const { rows } = await db.query<ScreenRow>(`SELECT ${COLUMNS} FROM chat_screens WHERE session_id = $1 ORDER BY created_at DESC`, [sessionId]);
  if (rows.length === 0) return [];
  const lower = message.toLowerCase();
  const named = rows.filter((r) => r.name.trim().length >= 4 && lower.includes(r.name.trim().toLowerCase())).slice(0, MAX_SHOWN);
  const latest = rows[0]!;
  const justAdded = Date.now() - latest.created_at.getTime() < JUST_ADDED_MS;
  const chosen = named.length > 0 ? named : justAdded || VISUAL_QUESTION.test(message) ? [latest] : [];
  const shown: Array<{ label: string; url: string }> = [];
  for (const r of chosen) {
    try {
      const buffer = await downloadBlob(r.annotated_blob_name ?? r.blob_name);
      const mime = r.annotated_blob_name !== null ? 'image/png' : r.content_type;
      shown.push({ label: r.annotation_note !== null ? `${r.name} (the user's marks: ${r.annotation_note})` : r.name, url: `data:${mime};base64,${buffer.toString('base64')}` });
    } catch (err) {
      console.warn('[screens] could not load a screen to show:', err);
    }
  }
  return shown;
}

/** Stores an image in the chat's Screens panel without reading it (e.g. a page Athena captured and is looking at herself). */
export async function addScreenUnread(db: Pool, sessionId: string, input: { buffer: Buffer; contentType: string; name: string }): Promise<ChatScreen> {
  const blobName = await uploadBlob(input.buffer, input.contentType);
  await db.query(`INSERT INTO ai_chat_sessions (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [sessionId]);
  const { rows } = await db.query<ScreenRow>(
    `INSERT INTO chat_screens (session_id, blob_name, content_type, name, position, reading)
     VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(position), 0) + 1 FROM chat_screens WHERE session_id = $1), NULL)
     RETURNING ${COLUMNS}`,
    [sessionId, blobName, input.contentType, input.name.trim() || 'Screen'],
  );
  return toScreen(rows[0]!);
}
