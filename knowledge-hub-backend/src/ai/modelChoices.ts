/**
 * ai/modelChoices.ts — the models offered for "Ask another model". Each maps
 * to one of the app's model slots plus, where needed, which deployment and
 * API to use (the reasoning slot's deployments live on the reasoning endpoint).
 *
 * "Which one wrote this reply" is decided by the deployment actually behind it,
 * not by the name of the slot, so the menu can never offer the model that wrote
 * the reply as if it were a different one.
 */
import type { AiModel } from '../types/aiContext.js';
import { env } from '../config/env.js';

export interface ModelRoute {
  deployment: string;
  api: 'chat' | 'responses';
  /** Reasoning effort for this route's Responses calls; omitted uses the caller's default. */
  effort?: 'low' | 'medium' | 'high';
}

/** The route every graphics agent (presentation visuals, diagrams, design visuals) designs on. */
export function graphicsRoute(effort?: ModelRoute['effort']): ModelRoute {
  return { deployment: env.AZURE_OPENAI_DEPLOYMENT_GRAPHICS, api: 'responses', ...(effort ? { effort } : {}) };
}

export interface ModelChoice {
  id: string;
  label: string;
  model: AiModel;
  route?: ModelRoute;
}

export const MODEL_CHOICES: readonly ModelChoice[] = [
  // The light slot: a fast, cheaper model for a quick second view.
  { id: 'gpt-4o', label: 'GPT-4o (fast)', model: 'light' },
  { id: 'gpt-5.4', label: 'GPT-5.4', model: 'reasoning', route: { deployment: 'gpt-5.4', api: 'chat' } },
  { id: 'gpt-6-astra', label: 'GPT-6 Astra', model: 'reasoning', route: { deployment: 'gpt-6-astra', api: 'responses' } },
];

/** Personas that use a specific model (a MODEL_CHOICES id) rather than the defaults. */
export const PERSONA_MODELS: Record<string, string> = {
  podcast_prep: 'gpt-5.4',
};

export function findModelChoice(id: string): ModelChoice | undefined {
  return MODEL_CHOICES.find((c) => c.id === id);
}

/**
 * The choices to show in the menu: if two resolve to the same deployment (for example the light slot
 * pointing at gpt-5.4), only the one named for it is offered.
 */
export function offeredModelChoices(): ModelChoice[] {
  const key = (c: ModelChoice): string => `${choiceRoute(c).deployment}|${choiceRoute(c).api}`;
  return MODEL_CHOICES.filter((c) => c.route !== undefined || !MODEL_CHOICES.some((o) => o !== c && o.route !== undefined && key(o) === key(c)));
}

/** Personas that run on the reasoning slot, whose deployment (and API) the environment decides. */
const REASONING_SLOT_PERSONAS = new Set(['brainstorming', 'blog_post', 'demo_designer', 'web_designer', 'podcast_show_notes']);

/** The deployment a model slot points at in this environment. */
function slotDeployment(slot: AiModel): string {
  if (slot === 'standard') return env.AZURE_OPENAI_DEPLOYMENT_GPT4O;
  if (slot === 'light') return env.AZURE_OPENAI_DEPLOYMENT_GPT4O_MINI;
  return env.AZURE_OPENAI_DEPLOYMENT_GPT54;
}

type ModelSelection = Pick<ModelChoice, 'model' | 'route'>;

function choiceRoute(c: ModelSelection): ModelRoute {
  return c.route ?? { deployment: slotDeployment(c.model), api: 'chat' };
}

export function selectChatModel(persona: string, override?: AiModel, route?: ModelRoute, spreadsheet = false): ModelSelection {
  const specialist = override === undefined && REASONING_SLOT_PERSONAS.has(persona);
  const choice = override === undefined && !specialist ? findModelChoice(PERSONA_MODELS[persona] ?? '') : undefined;
  const selected = route ?? choice?.route;
  if (spreadsheet) {
    const deployment = selected?.deployment ?? (specialist ? slotDeployment('reasoning') : 'gpt-5.4');
    return { model: 'reasoning', route: { deployment, api: 'responses' } };
  }
  return { model: override ?? (specialist ? 'reasoning' : choice?.model ?? 'standard'), ...(selected && { route: selected }) };
}

/**
 * The MODEL_CHOICES id a persona's replies normally come from — so "Ask another model" can say which one
 * would just repeat the reply it is under. Compare real deployments, not slot names.
 */
export function defaultModelIdForPersona(persona: string): string | undefined {
  const selection = selectChatModel(persona);
  const target: ModelRoute = selection.model === 'reasoning' && !selection.route
    ? { deployment: env.AZURE_OPENAI_DEPLOYMENT_GPT54, api: env.AZURE_OPENAI_GPT54_API === 'responses' ? 'responses' : 'chat' }
    : choiceRoute(selection);
  return offeredModelChoices().find((c) => {
    const r = choiceRoute(c);
    return r.deployment === target.deployment && r.api === target.api;
  })?.id;
}
