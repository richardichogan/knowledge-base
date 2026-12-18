/**
 * ai/chatWebTools.ts — Athena's external page tools: screenshots, public web page reads and ICA retrieval.
 */
import type { Pool } from 'pg';
import { AI_DRAFT_SOURCE_MAX_CHARS } from '../config/constants.js';
import { isScreenshotServiceConfigured, takeScreenshots, type ShotDevice } from '../services/screenshotClient.js';
import { readPublicPage, readingExcerpt } from '../utils/articleReading.js';
import { getOutput } from './chatOutputs.js';
import { addScreenUnread } from './chatScreens.js';
import { icaChat } from './icaClient.js';
import { promptGuidance } from './operationalGuidance.js';
import { readArticle } from './sourceReader.js';

const MAX_SCREENSHOT_DEVICES = 3;
const SCREEN_NAME_CHARS = 120;

// ── screenshot_page ─────────────────────────────────────────────────────────

/**
 * Pictures to show the model after this round of tool calls. A tool result
 * can carry `__images` (data URLs with labels); the conversation loop takes
 * them out of the text result and adds them as a picture message.
 */
export interface ToolImages { __images?: Array<{ label: string; url: string }> }

export async function screenshotPage(db: Pool, args: Record<string, unknown>, sessionId: string | undefined): Promise<unknown> {
  if (!isScreenshotServiceConfigured()) return { error: 'Screenshots are not available (the screenshot service is not configured).' };
  const devices = (Array.isArray(args['devices']) ? args['devices'] : ['desktop', 'mobile'])
    .filter((d): d is ShotDevice => d === 'desktop' || d === 'tablet' || d === 'mobile').slice(0, MAX_SCREENSHOT_DEVICES);
  const outputId = typeof args['output_id'] === 'string' ? args['output_id'].trim() : '';
  let url = typeof args['url'] === 'string' ? args['url'].trim() : '';
  let html: string | undefined;
  let label = url;
  if (outputId !== '') {
    const output = /^[0-9a-f-]{36}$/i.test(outputId) ? await getOutput(db, outputId) : null;
    if (output === null || output.sessionId !== sessionId || output.format !== 'html') return { error: 'No html mock-up with that output_id in this chat.' };
    html = output.versions[output.versions.length - 1]!.content;
    label = `${output.title} (v${output.versions.length.toString()})`;
  } else {
    if (url === '') return { error: 'Give a url or an output_id.' };
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    label = url;
  }
  try {
    const shot = await takeScreenshots({ ...(html !== undefined ? { html } : { url }), devices: devices.length > 0 ? devices : ['desktop', 'mobile'], fullPage: true });
    const name = html !== undefined ? label : (shot.title !== '' ? shot.title : new URL(shot.finalUrl || url).hostname);
    if (sessionId !== undefined) {
      for (const img of shot.images) {
        await addScreenUnread(db, sessionId, { buffer: Buffer.from(img.base64, 'base64'), contentType: img.mimeType, name: `${name} — ${img.device}`.slice(0, SCREEN_NAME_CHARS) })
          .catch((err: unknown) => { console.warn('[screenshot] could not add to Screens:', err); });
      }
    }
    const result: Record<string, unknown> & ToolImages = {
      captured: shot.images.map((i) => `${i.device} (${i.width.toString()}px wide, top ${i.height.toString()}px of the page)`),
      title: shot.title,
      ...(html === undefined && { finalUrl: shot.finalUrl }),
      note: 'The screenshots are attached for you to look at now, and added to the chat\'s Screens panel. Judge the layout from the pictures.',
      __images: shot.images.map((i) => ({ label: `${name} — ${i.device}`, url: `data:${i.mimeType};base64,${i.base64}` })),
    };
    return result;
  } catch (err) {
    return { error: `Could not capture ${label}: ${err instanceof Error ? err.message : String(err)}. Tell the user plainly; don't describe the page from memory.` };
  }
}

// ── fetch_web_page ──────────────────────────────────────────────────────────

export async function fetchWebPage(args: Record<string, unknown>): Promise<unknown> {
  const rawUrl = typeof args['url'] === 'string' ? args['url'].trim() : '';
  if (rawUrl === '') return { error: 'url is required' };

  try {
    if (args['fullDocument'] === true) {
      const article = await readArticle(rawUrl, '');
      if (article.text.length > AI_DRAFT_SOURCE_MAX_CHARS) return { error: 'The complete article exceeds the drafting context; select a smaller original.', url: rawUrl };
      return { success: true, url: rawUrl, title: article.title, content: article.text, truncated: false, roadmapItemId: article.roadmapItemId,
        coverage: 'Complete article', method: article.method };
    }
    const { title, text, roadmapItemId } = await readPublicPage(rawUrl);
    const excerpt = readingExcerpt(text);
    return {
      success: true,
      url: rawUrl,
      ...(roadmapItemId && { roadmapItemId }),
      title,
      content: excerpt.text,
      truncated: excerpt.truncated,
      coverage: excerpt.truncated ? 'Opening, middle and conclusion excerpts; not the full article' : 'Complete extracted page text',
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Fetch failed', url: rawUrl };
  }
}

// ── search_ica ───────────────────────────────────────────────────────────────

export async function searchIca(args: Record<string, unknown>): Promise<unknown> {
  const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
  if (query === '') return { error: 'query is required' };

  try {
    const direction = await promptGuidance('ica-retrieval-step');
    const { content, modelUsed } = await icaChat([
      ...(direction !== '' ? [{ role: 'system' as const, content: direction }] : []),
      { role: 'user', content: query },
    ]);
    return { success: true, source: 'ica', modelUsed, content };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'ICA request failed' };
  }
}
