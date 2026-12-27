import { DefaultAzureCredential } from '@azure/identity';
import { BlobSASPermissions, generateBlobSASQueryParameters } from '@azure/storage-blob';
import { randomUUID } from 'node:crypto';
import { getAthenaStorage } from './athenaStorage.js';
import { getDb } from '../db/db.js';
import { AiError } from '../types/errors.js';
import { IMAGE_SAS_EXPIRY_YEARS, BLOB_UPLOAD_TIMEOUT_MS } from '../config/constants.js';
import { recordAiUsage, tokenUsageFrom } from '../ai/aiUsage.js';
import { analyzeImageWithVision } from './visionAnalyzer.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import type { OperationalGuidanceId } from '../ai/operationalGuidance.js';
import { env } from '../config/env.js';

const IMAGE_ERROR_CHARS = 300;

const IMAGE_TIMEOUT_MS = 150_000;
const MAX_ENCODED_IMAGE_LENGTH = 34_000_000;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const credential = new DefaultAzureCredential();

const IMAGE_SIZES = { landscape: '1536x1024', portrait: '1024x1536', square: '1024x1024' } as const;
export type ImageOrientation = keyof typeof IMAGE_SIZES;

interface ImageRequest {
  /** The complete prompt sent to the image model. */
  prompt: string;
  /** Stored as the image's caption. */
  caption: string;
  orientation: ImageOrientation;
  /** What the vision reading should report, so Athena can read the picture back. */
  analysisPrompt: string;
  /** Ends each failure message, saying what was not saved. */
  failureNote: string;
  usage: { feature: string; persona: string };
  signal?: AbortSignal | undefined;
}

async function imageGuidance(id: OperationalGuidanceId): Promise<string> {
  const guidance = await promptGuidance(id);
  if (!guidance) throw new AiError(`Required image guidance is unavailable: ${id}.`);
  return guidance;
}

export async function generateScriptVisualImage(prompt: string, description: string, signal?: AbortSignal): Promise<string> {
  const [style, direction, analysisPrompt] = await Promise.all([
    promptGuidance('script-visual-image-style'),
    imageGuidance('script-visual-image-direction'),
    imageGuidance('script-visual-image-analysis'),
  ]);
  return generateStoredImage({
    prompt: [style, prompt, direction].filter(Boolean).join('\n'),
    caption: description, orientation: 'landscape',
    analysisPrompt,
    failureNote: 'No replacement visuals were saved.',
    usage: { feature: 'script-visual-images', persona: 'ariadne' }, signal,
  }).then(image => image.url);
}

/** A picture Athena makes in chat from her own brief: labels and wording are part of the picture. */
export async function generateChatImage(brief: string, title: string, orientation: ImageOrientation, signal?: AbortSignal): Promise<{ id: string; url: string; analysis: string }> {
  const [direction, analysisPrompt] = await Promise.all([
    imageGuidance('chat-image-direction'),
    imageGuidance('chat-image-analysis'),
  ]);
  return generateStoredImage({
    prompt: [brief, direction].join('\n'),
    caption: title, orientation,
    analysisPrompt,
    failureNote: 'No image was created.',
    usage: { feature: 'chat-images', persona: 'athena' }, signal,
  });
}

async function generateStoredImage(request: ImageRequest): Promise<{ id: string; url: string; analysis: string }> {
  const { signal, failureNote, usage: source } = request;
  const startedAt = Date.now();
  const timeout = AbortSignal.timeout(IMAGE_TIMEOUT_MS);
  const abortSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const storage = getAthenaStorage();
  let usage: ReturnType<typeof tokenUsageFrom> | undefined;
  try {
    const token = await credential.getToken('https://ai.azure.com/.default', { abortSignal });
    const response = await fetch(`${env.AZURE_OPENAI_IMAGE_ENDPOINT.replace(/\/+$/, '')}/openai/v1/images/generations`, {
      method: 'POST', signal: abortSignal,
      headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: env.AZURE_OPENAI_IMAGE_DEPLOYMENT, n: 1, size: IMAGE_SIZES[request.orientation], quality: 'high', prompt: request.prompt }),
    });
    if (!response.ok) {
      // The service says why it declined (for example its content rules); pass that on rather than a bare status.
      const reason = await response.json().then((body: unknown) => (body as { error?: { message?: unknown } }).error?.message, () => undefined);
      throw new AiError(`Sunburst image generation failed (${response.status})${typeof reason === 'string' && reason.trim() !== '' ? `: ${reason.trim().slice(0, IMAGE_ERROR_CHARS)}` : ''}. ${failureNote}`);
    }
    const raw: unknown = await response.json();
    const result = raw as { data?: Array<{ b64_json?: unknown }>; usage?: Record<string, unknown> };
    usage = tokenUsageFrom(result.usage);
    const encoded = result.data?.[0]?.b64_json;
    if (typeof encoded !== 'string' || encoded.length > MAX_ENCODED_IMAGE_LENGTH) throw new AiError('Sunburst returned an invalid or oversized image.');
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw new AiError('Sunburst did not return a PNG image.');
    abortSignal.throwIfAborted();
    const analysis = await analyzeImageWithVision(bytes, 'image/png', request.analysisPrompt, { signal: abortSignal });
    if (!analysis.trim()) throw new AiError(`The generated illustration could not be read for Athena. ${failureNote}`);
    abortSignal.throwIfAborted();
    const id = randomUUID();
    const blob = storage.service.getContainerClient('kb-images').getBlockBlobClient(id);
    await blob.uploadData(bytes, { blobHTTPHeaders: { blobContentType: 'image/png' },
      abortSignal: signal ? AbortSignal.any([signal, AbortSignal.timeout(BLOB_UPLOAD_TIMEOUT_MS)]) : AbortSignal.timeout(BLOB_UPLOAD_TIMEOUT_MS) });
    const expiresOn = new Date();
    expiresOn.setFullYear(expiresOn.getFullYear() + IMAGE_SAS_EXPIRY_YEARS);
    const sas = generateBlobSASQueryParameters({
      containerName: 'kb-images', blobName: id, permissions: BlobSASPermissions.parse('r'), expiresOn,
    }, storage.credential).toString();
    const url = `${blob.url}?${sas}`;
    try {
      await getDb().query(
        `INSERT INTO kb_images (id, blob_url, ocr_text, vision_analysis, caption) VALUES ($1,$2,'',$3,$4)`,
        [id, url, analysis, request.caption],
      );
    } catch (error) {
      await blob.deleteIfExists().catch(cleanupError => { console.error('[Script visuals] Failed to remove an unregistered generated image:', cleanupError); });
      throw error;
    }
    recordAiUsage({ ...source, slot: 'images', deployment: env.AZURE_OPENAI_IMAGE_DEPLOYMENT,
      api: 'images', durationMs: Date.now() - startedAt, ok: true, ...usage });
    return { id, url, analysis };
  } catch (error) {
    recordAiUsage({ ...source, slot: 'images', deployment: env.AZURE_OPENAI_IMAGE_DEPLOYMENT,
      api: 'images', durationMs: Date.now() - startedAt, ok: false, error: error instanceof Error ? error.message : String(error), ...usage });
    console.error(`[${source.feature}] Sunburst image generation or storage failed:`, error instanceof Error ? error.message : error);
    throw error;
  }
}
