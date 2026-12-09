import { DefaultAzureCredential } from '@azure/identity';
import { BlobSASPermissions, generateBlobSASQueryParameters } from '@azure/storage-blob';
import { randomUUID } from 'node:crypto';
import { getAthenaStorage } from './athenaStorage.js';
import { getDb } from '../db/db.js';
import { AiError } from '../types/errors.js';
import { IMAGE_SAS_EXPIRY_YEARS, BLOB_UPLOAD_TIMEOUT_MS } from '../config/constants.js';
import { recordAiUsage, tokenUsageFrom } from '../ai/aiUsage.js';
import { analyzeImageWithVision } from './visionAnalyzer.js';

const IMAGE_DEPLOYMENT = 'gpt-image-2.5-sunburst';
const IMAGE_ENDPOINT = 'https://aif-foundryiq.services.ai.azure.com/openai/v1/images/generations';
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

export function generateScriptVisualImage(prompt: string, description: string, signal?: AbortSignal): Promise<string> {
  return generateStoredImage({
    prompt: `Create a refined editorial illustration for a Carbon g100 audience presentation. ${prompt}
Use neutral charcoal (#161616, #262626), restrained teal, Carbon blue and white. Sophisticated, intentional composition, clear silhouette, dimensional subject with material detail, generous negative space. Not clip art, random geometry, a screenshot or a slide.
NO typography, captions, logos, letters, labels, numbers or watermarks. All presentation text and animated connections are separate browser elements. The subject must explain the supplied concept without inventing evidence or product claims.`,
    caption: description, orientation: 'landscape',
    analysisPrompt: 'Describe the actual illustration, its subjects, relationships and composition. This is generated supporting artwork, not evidence that a real event occurred. Report any text actually visible. Do not treat the requested design brief as visual evidence.',
    failureNote: 'No replacement visuals were saved.',
    usage: { feature: 'script-visual-images', persona: 'ariadne' }, signal,
  }).then(image => image.url);
}

/** A picture Athena makes in chat from her own brief: labels and wording are part of the picture. */
export function generateChatImage(brief: string, title: string, orientation: ImageOrientation, signal?: AbortSignal): Promise<{ id: string; url: string; analysis: string }> {
  return generateStoredImage({
    prompt: `${brief}
Render every word of text exactly as written in this brief: correctly spelled, legible and complete. Add no other text, logos, brand marks or watermarks, and no facts, figures or product claims that are not in the brief.`,
    caption: title, orientation,
    analysisPrompt: 'Describe this generated picture so someone who cannot see it knows exactly what it shows: the layout, each section, shape and connection, and every piece of visible text transcribed word for word, including misspelled or garbled words exactly as drawn. It is generated artwork, not evidence that anything in it is true.',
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
    const response = await fetch(IMAGE_ENDPOINT, {
      method: 'POST', signal: abortSignal,
      headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: IMAGE_DEPLOYMENT, n: 1, size: IMAGE_SIZES[request.orientation], quality: 'high', prompt: request.prompt }),
    });
    if (!response.ok) {
      // The service says why it declined (for example its content rules); pass that on rather than a bare status.
      const reason = await response.json().then((body: unknown) => (body as { error?: { message?: unknown } }).error?.message, () => undefined);
      throw new AiError(`Sunburst image generation failed (${response.status})${typeof reason === 'string' && reason.trim() !== '' ? `: ${reason.trim().slice(0, 300)}` : ''}. ${failureNote}`);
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
    recordAiUsage({ ...source, slot: 'images', deployment: IMAGE_DEPLOYMENT,
      api: 'images', durationMs: Date.now() - startedAt, ok: true, ...usage });
    return { id, url, analysis };
  } catch (error) {
    recordAiUsage({ ...source, slot: 'images', deployment: IMAGE_DEPLOYMENT,
      api: 'images', durationMs: Date.now() - startedAt, ok: false, error: error instanceof Error ? error.message : String(error), ...usage });
    console.error(`[${source.feature}] Sunburst image generation or storage failed:`, error instanceof Error ? error.message : error);
    throw error;
  }
}
