/**
 * Vision analysis using Azure OpenAI GPT-4V.
 * Analyzes image content semantically (diagrams, charts, layouts, etc)
 * to provide context Athena can understand and search.
 */

import { env } from '../config/env.js';
import { recordAiUsage, tokenUsageFrom, type TokenUsage } from '../ai/aiUsage.js';
import { recordAiInteraction } from '../ai/aiLedger.js';
import { aiFailureCode, type AiFailureCode } from '../ai/aiWorkflow.js';
import { promptGuidance } from '../ai/operationalGuidance.js';

interface VisionResponse {
  choices: Array<{ message: { content?: string | null; refusal?: string | null }; finish_reason?: string }>;
  usage?: Record<string, unknown>;
}

class VisionRequestError extends Error {
  constructor(readonly aiFailureCode: Extract<AiFailureCode, 'provider-http' | 'provider-refused' | 'provider-empty' | 'provider-incomplete'>, message: string) {
    super(message);
    this.name = 'VisionRequestError';
  }
}

async function requestVision(feature: string, slot: string, deployment: string, url: string, init: RequestInit & { body: string }): Promise<VisionResponse> {
  const startedAt = Date.now();
  let usage: TokenUsage | undefined;
  const ledger = (outcome: { response?: unknown; error?: unknown }): void => {
    recordAiInteraction({ feature, deployment, api: 'chat', request: JSON.parse(init.body) as unknown, ...outcome, durationMs: Date.now() - startedAt });
  };
  try {
    const response = await fetch(url, init);
    if (!response.ok) throw new VisionRequestError('provider-http', `Vision request failed with HTTP ${response.status}.`);
    const data = await response.json() as VisionResponse;
    usage = tokenUsageFrom(data.usage);
    const choice = data.choices?.[0];
    if (choice?.finish_reason === 'content_filter' || choice?.finish_reason === 'refusal' || choice?.message?.refusal) {
      throw new VisionRequestError('provider-refused', 'Vision provider refused the image request.');
    }
    if (typeof choice?.message?.content !== 'string' || choice.message.content.trim() === '') {
      throw new VisionRequestError('provider-empty', 'Vision provider returned no text content.');
    }
    if (choice.finish_reason !== 'stop' && choice.finish_reason !== 'length') {
      throw new VisionRequestError('provider-incomplete', 'Vision provider returned an incomplete response.');
    }
    const truncated = choice.finish_reason === 'length';
    recordAiUsage({ feature, slot, deployment, api: 'chat', durationMs: Date.now() - startedAt,
      ok: !truncated, error: truncated ? 'Vision response was truncated' : undefined,
      failureCode: truncated ? 'response-truncated' : undefined, ...usage });
    ledger({ response: data });
    return data;
  } catch (error) {
    recordAiUsage({ feature, slot, deployment, api: 'chat', durationMs: Date.now() - startedAt,
      ok: false, error: error instanceof Error ? error.message : String(error), failureCode: aiFailureCode(error), ...usage });
    ledger({ error });
    throw error;
  }
}

/**
 * Analyze an image buffer using GPT-4V vision capabilities via Azure OpenAI.
 * Returns a semantic description of the image content.
 */
export async function analyzeImageWithVision(
  imageBuffer: Buffer,
  mimeType: string,
  userQuestion?: string,
  options: { designReview?: boolean; signal?: AbortSignal } = {},
): Promise<string> {
  try {
    options.signal?.throwIfAborted();
    if (options.designReview === true && env.AZURE_OPENAI_ENDPOINT_GPT54) {
      // Falls back to the quick read below if the detailed one fails or runs long.
      const detailed = await readScreenForDesignReview(imageBuffer, mimeType, userQuestion, options.signal).catch((err: unknown) => {
        options.signal?.throwIfAborted();
        console.warn('[visionAnalyzer] Design-review read failed; using the quick read.', err);
        return '';
      });
      if (detailed !== '') return detailed;
    }
    if (!env.AZURE_OPENAI_ENDPOINT || !env.AZURE_OPENAI_API_KEY) {
      console.warn('[visionAnalyzer] Azure OpenAI credentials not configured, skipping vision analysis');
      return '';
    }
    const apiKey = env.AZURE_OPENAI_API_KEY;

    const base64Image = imageBuffer.toString('base64');

    // Use Azure OpenAI REST API directly to avoid SDK version issues
    const data = await requestVision('image-description', 'standard', env.AZURE_OPENAI_DEPLOYMENT_GPT4O,
      `${env.AZURE_OPENAI_ENDPOINT}/openai/deployments/${env.AZURE_OPENAI_DEPLOYMENT_GPT4O}/chat/completions?api-version=${env.AZURE_OPENAI_API_VERSION}`, {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: [
                  `${await promptGuidance('image-description-brief')} Distinguish direct visual evidence from `
                    + 'your inference, and do not invent details that are not visible.',
                  userQuestion?.trim()
                    ? `Pay particular attention to evidence relevant to this user question: ${userQuestion.trim()}`
                    : '',
                ].filter(Boolean).join('\n'),
              },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${mimeType};base64,${base64Image}`,
                },
              },
            ],
          },
        ],
        max_completion_tokens: 3000,
      }),
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(SCREEN_READ_TIMEOUT_MS)]) : AbortSignal.timeout(SCREEN_READ_TIMEOUT_MS),
    });
    const content = data.choices?.[0]?.message?.content;

    if (typeof content !== 'string' || content.trim() === '') {
      console.warn('[visionAnalyzer] No text content in vision response');
      return '';
    }

    return data.choices[0]?.finish_reason === 'length' ? `${content}\n\n${CUT_OFF_NOTE}` : content;
  } catch (err) {
    options.signal?.throwIfAborted();
    console.error('[visionAnalyzer] Vision analysis failed:', err);
    // Return empty string on failure so processing continues with OCR fallback
    return '';
  }
}

/**
 * Demo Designer screenshots: the reasoning model (gpt-5.4) reads the screen
 * with a design-review brief and a much larger budget, so the review is based
 * on layout, hierarchy, states and every label, not a short general summary.
 */
const SCREEN_READ_TIMEOUT_MS = 75_000;

async function readScreenForDesignReview(imageBuffer: Buffer, mimeType: string, userQuestion?: string, signal?: AbortSignal): Promise<string> {
  const deployment = env.AZURE_OPENAI_DEPLOYMENT_SCREEN_READ ?? env.AZURE_OPENAI_DEPLOYMENT_GPT54;
  const data = await requestVision('screen-read', 'bulk', deployment,
    `${env.AZURE_OPENAI_ENDPOINT_GPT54}/openai/deployments/${deployment}/chat/completions?api-version=${env.AZURE_OPENAI_API_VERSION}`, {
    method: 'POST',
    headers: { 'api-key': env.AZURE_OPENAI_API_KEY_GPT54 ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{
        role: 'user',
        content: [
          {
            type: 'text',
            text: [
              await promptGuidance('screen-design-read-checklist'),
              'Separate what is visible from your inference. Do not invent anything that is not on screen.',
              userQuestion?.trim() ? `The designer's question, so note evidence relevant to it: ${userQuestion.trim()}` : '',
            ].filter(Boolean).join('\n'),
          },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBuffer.toString('base64')}`, detail: 'high' } },
        ],
      }],
      max_completion_tokens: 8000,
    }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(SCREEN_READ_TIMEOUT_MS)]) : AbortSignal.timeout(SCREEN_READ_TIMEOUT_MS),
  });
  const content = data.choices?.[0]?.message?.content ?? '';
  return content !== '' && data.choices[0]?.finish_reason === 'length' ? `${content}\n\n${CUT_OFF_NOTE}` : content;
}

/** Added when a read hit its length limit, so Athena says so instead of guessing what's missing. */
const CUT_OFF_NOTE = '[This read was cut off before the end of the screenshot — anything after this point is missing. Say so and ask the user to crop or split the screenshot if it matters.]';

/** One screen sent to reviewScreensWithVision. */
export interface ScreenImage {
  buffer: Buffer;
  mimeType: string;
  /** Step name, e.g. "Case detail". */
  label: string;
  /** What the user wrote about the areas the user marked on this screen (marked as numbered orange boxes). */
  note?: string | undefined;
}

const SCREEN_REVIEW_TIMEOUT_MS = 150_000;

/**
 * Looks at several screens together (the reasoning model sees the images
 * themselves): a journey review focused on what changes between steps, or a
 * focused look at the areas the user marked. Returns '' if it can't run.
 */
export async function reviewScreensWithVision(
  screens: ScreenImage[],
  mode: 'journey' | 'focus',
  question: string,
): Promise<string> {
  if (!env.AZURE_OPENAI_ENDPOINT_GPT54 || screens.length === 0) return '';
  let guidance: string;
  try {
    guidance = await promptGuidance(mode === 'journey' ? 'screen-journey-review' : 'screen-focus-review');
  } catch (err) {
    console.error('[visionAnalyzer] Screen review guidance could not be read:', err);
    return '';
  }
  const brief = mode === 'journey'
    ? [
        `These ${screens.length.toString()} screenshots are one user journey, in order: ${screens.map((s, i) => `${(i + 1).toString()}. ${s.label}`).join(', ')}.`,
        guidance,
        'Orange numbered boxes are areas the user marked; give them particular attention, with their notes.',
      ]
    : [
        'The user marked areas on this screen as numbered orange boxes and wants them looked at closely.',
        guidance,
      ];
  const content: Array<Record<string, unknown>> = [
    { type: 'text', text: [...brief, question.trim() !== '' ? `The user's question: ${question.trim()}` : ''].filter(Boolean).join('\n') },
  ];
  screens.forEach((s, i) => {
    content.push({ type: 'text', text: `Screen ${(i + 1).toString()}: ${s.label}${s.note ? ` — the user's note on the marked areas: ${s.note}` : ''}` });
    content.push({ type: 'image_url', image_url: { url: `data:${s.mimeType};base64,${s.buffer.toString('base64')}`, detail: 'high' } });
  });
  try {
    const deployment = env.AZURE_OPENAI_DEPLOYMENT_SCREEN_READ ?? env.AZURE_OPENAI_DEPLOYMENT_GPT54;
    const data = await requestVision('screen-review', 'bulk', deployment,
      `${env.AZURE_OPENAI_ENDPOINT_GPT54}/openai/deployments/${deployment}/chat/completions?api-version=${env.AZURE_OPENAI_API_VERSION}`, {
      method: 'POST',
      headers: { 'api-key': env.AZURE_OPENAI_API_KEY_GPT54 ?? '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content }], max_completion_tokens: 10_000 }),
      signal: AbortSignal.timeout(SCREEN_REVIEW_TIMEOUT_MS),
    });
    const text = data.choices[0]?.message.content ?? '';
    return data.choices[0]!.finish_reason === 'length' ? `${text}\n\n${CUT_OFF_NOTE}` : text;
  } catch (err) {
    console.error('[visionAnalyzer] Screen review failed:', err);
    return '';
  }
}
