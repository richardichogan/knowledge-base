/**
 * services/screenshotClient.ts — asks the internal screenshot service
 * (screenshot-service/, deployed as imagine-demo-sandbox-shot) to render a public web page
 * or an HTML mock-up at device sizes, for Athena to look at.
 */
import { env } from '../config/env.js';
import { IntegrationError, ValidationError } from '../types/errors.js';
import type { ScriptVisualScene } from '../utils/scriptVisuals.js';
import type { ScriptLayoutReview } from '../utils/scriptVisualJobs.js';

const CAPTURE_ISSUES = { summaryChars: 300, detailChars: 1000 };

export type ShotDevice = 'desktop' | 'tablet' | 'mobile';

export interface ShotImage {
  device: ShotDevice;
  width: number;
  height: number;
  mimeType: string;
  base64: string;
}

/** The service scales to zero, so the first capture after a quiet spell includes its start-up. */
const SHOT_TIMEOUT_MS = 110_000;

export function isScreenshotServiceConfigured(): boolean {
  return (env.SCREENSHOT_SERVICE_URL ?? '') !== '' && (env.SCREENSHOT_SERVICE_KEY ?? '') !== '';
}

export async function takeScreenshots(
  input: { url?: string; html?: string; devices: ShotDevice[]; fullPage?: boolean },
): Promise<{ images: ShotImage[]; title: string; finalUrl: string }> {
  if (!isScreenshotServiceConfigured()) throw new Error('The screenshot service is not configured.');
  const response = await fetch(`${env.SCREENSHOT_SERVICE_URL!.replace(/\/+$/, '')}/shot`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-shot-key': env.SCREENSHOT_SERVICE_KEY! },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(SHOT_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => ({})) as { images?: ShotImage[]; title?: string; finalUrl?: string; error?: string };
  if (!response.ok) throw new Error(body.error ?? `Screenshot failed (${response.status.toString()})`);
  return { images: body.images ?? [], title: body.title ?? '', finalUrl: body.finalUrl ?? input.url ?? '' };
}

/** Require a measured result for each requested slide, in order; an empty or older service response is not a pass. */
export function readLayoutReview(value: unknown, scenes: readonly { id: string; title: string }[]): ScriptLayoutReview {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1
    || !('slides' in value) || !Array.isArray(value.slides) || value.slides.length !== scenes.length || !scenes.length) {
    throw new IntegrationError('Slide layout review', 'The renderer did not return a result for every slide. No visuals were changed.');
  }
  const issues: string[] = [];
  for (const [index, raw] of (value.slides as unknown[]).entries()) {
    const scene = scenes[index]!;
    if (!raw || typeof raw !== 'object' || !('id' in raw) || raw.id !== scene.id || !('issue' in raw)
      || (raw.issue !== null && (typeof raw.issue !== 'string' || !raw.issue.trim()))) {
      throw new IntegrationError('Slide layout review', 'The renderer returned an incomplete or mismatched slide check. No visuals were changed.');
    }
    if (typeof raw.issue === 'string') issues.push(`"${scene.title}": ${raw.issue.slice(0, CAPTURE_ISSUES.summaryChars)}`);
  }
  if (issues.length) throw new ValidationError(`The rendered layout still does not fit after refitting. ${issues.join(' ')} No visuals were changed.`);
  return { version: 1, sceneIds: scenes.map(scene => scene.id) };
}

/** The renderer's raw answer for these slides, before any slide with an issue is turned into an error. */
export async function requestLayoutReview(scenes: ScriptVisualScene[], signal: AbortSignal): Promise<unknown> {
  if (!isScreenshotServiceConfigured()) throw new IntegrationError('Slide layout review', 'The renderer is not configured. No visuals were changed.');
  // Only drawables cross into the internal browser service, not the note, spoken blocks or cue quotations.
  const drawables = scenes.map(({ cue: _cue, items, ...scene }) => ({ ...scene, items: items.map(({ label, detail }) => ({ label, detail })) }));
  const response = await fetch(`${env.SCREENSHOT_SERVICE_URL!.replace(/\/+$/, '')}/slide-fit`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-shot-key': env.SCREENSHOT_SERVICE_KEY! },
    redirect: 'error', body: JSON.stringify({ scenes: drawables }), signal: AbortSignal.any([signal, AbortSignal.timeout(SHOT_TIMEOUT_MS)]),
  });
  if (!response.ok) throw new IntegrationError('Slide layout review', `The renderer could not check the slides (HTTP ${response.status}). No visuals were changed.`);
  return response.json();
}

/** Ids of the slides the renderer measured as not fitting. */
export function failingLayoutSceneIds(value: unknown): Set<string> {
  const slides = value && typeof value === 'object' && 'slides' in value && Array.isArray(value.slides) ? value.slides as unknown[] : [];
  return new Set(slides.flatMap(raw => raw && typeof raw === 'object' && 'id' in raw && typeof raw.id === 'string'
    && 'issue' in raw && typeof raw.issue === 'string' && raw.issue.trim() ? [raw.id] : []));
}

/** Scene-specific render findings used for a bounded, targeted HTML correction. */
export function failingLayoutSceneIssues(value: unknown): Array<{ sceneId: string; issue: string }> {
  const slides = value && typeof value === 'object' && 'slides' in value && Array.isArray(value.slides) ? value.slides as unknown[] : [];
  return slides.flatMap(raw => raw && typeof raw === 'object' && 'id' in raw && typeof raw.id === 'string'
    && 'issue' in raw && typeof raw.issue === 'string' && raw.issue.trim()
    ? [{ sceneId: raw.id, issue: raw.issue.slice(0, CAPTURE_ISSUES.detailChars) }] : []);
}

export async function reviewScriptLayouts(scenes: ScriptVisualScene[], signal: AbortSignal): Promise<ScriptLayoutReview> {
  return readLayoutReview(await requestLayoutReview(scenes, signal), scenes);
}
