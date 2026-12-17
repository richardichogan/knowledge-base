/**
 * routes/promptGuidance.ts — editable prompt wording the web app sends to Athena.
 *
 *   POST /api/prompt-guidance/:id  { vars? } → { text }  (text is '' when the guidance has been cleared)
 */

import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { HTTP_STATUS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import { WEB_PROMPTS, type WebPromptId } from '../ai/promptGuidance/web.js';

export const promptGuidanceRouter = Router();

function webPromptId(value: unknown): WebPromptId | undefined {
  return WEB_PROMPTS.find(item => item.id === value)?.id;
}

function parseVars(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ValidationError('vars must be an object of strings.');
  const vars: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string' && typeof item !== 'number') throw new ValidationError('vars must be an object of strings.');
    vars[key] = String(item);
  }
  return vars;
}

promptGuidanceRouter.post('/:id', (req: Request, res: Response, next: NextFunction): void => {
  const id = webPromptId(req.params['id']);
  if (!id) { next(new ValidationError('Unknown prompt guidance.')); return; }
  let vars: Record<string, string>;
  try { vars = parseVars((req.body as { vars?: unknown } | undefined)?.vars); } catch (err) { next(err); return; }
  void promptGuidance(id, vars).then((text) => {
    // Cleared guidance is valid ('' ): the web app then sends only its code-owned wording.
    const body: ApiSuccess<{ text: string }> = { success: true, data: { text } };
    res.status(HTTP_STATUS.OK).json(body);
  }).catch(next);
});
