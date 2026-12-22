import { env } from '../config/env.js';
import { AiError, AiOutputLimitError, AiTimeoutError, ConfigurationError, KnowledgeHubError, ValidationError } from '../types/errors.js';
import {
  AI_DEFAULT_MAX_TOKENS,
  AI_REQUEST_TIMEOUT_MS,
  AI_REASONING_MODEL_REQUEST_TIMEOUT_MS,
} from '../config/constants.js';
import type { ConversationMessage, AiModel } from '../types/aiContext.js';
import type { ModelRoute } from './modelChoices.js';
import { recordAiUsage, tokenUsageFrom } from './aiUsage.js';
import type { TokenUsage } from './aiUsage.js';
import { request as requestHttp } from 'undici';
import { STATUS_CODES } from 'node:http';
import { reviewContextTokens } from './knowledge/reviewContext.js';
import { currentAgentAttempt } from '../agents/attempt.js';
import { beginAssignmentModelCall, type AssignmentModelCall } from '../agents/workforce/modelBudget.js';
import { recordTurnTrace, traceModelCall, withTurnSpan } from './turnTrace.js';
import { agentLessonsBlock } from './agentContext.js';
import { currentAgent } from './aiLedger.js';
import { currentContextManifest } from './contextManifest.js';

const DEFAULT_CHAT_TEMPERATURE = 0.7;
/** Athena chat's tool rounds think before answering; without an explicit effort these models barely reason. */
const CHAT_REASONING_EFFORT = 'low';
/** Reasoning tokens count against the output cap, so they get their own room rather than squeezing the reply. */
const CHAT_REASONING_HEADROOM_TOKENS = 4_000;
const AI_RESPONSE_HEADERS_TIMEOUT_MS = 30_000;
const NATIVE_FETCH_HEADERS_TIMEOUT_MS = 300_000;
const MAX_ERROR_DETAILS_CHARS = 300;

function attemptSignal(signal?: AbortSignal): AbortSignal | undefined {
  const attempt = currentAgentAttempt();
  const worker = attempt?.budgetSignal ?? attempt?.signal;
  return worker && signal && worker !== signal ? AbortSignal.any([worker, signal]) : worker ?? signal;
}

function stoppedReason(signal: AbortSignal): KnowledgeHubError {
  const reason: unknown = signal.reason;
  return reason instanceof KnowledgeHubError ? reason : new AiStoppedError();
}

function transportCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  return error.cause !== error ? transportCode(error.cause) : undefined;
}

/** Retry only before headers: no tool execution or partial answer is replayed. */
async function fetchModelStream(
  url: string, init: RequestInit, signal: AbortSignal,
  maxOutputTokens: number, onActivity?: (line: string) => void,
): Promise<{ response: Response; budget: AssignmentModelCall | undefined }> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    await recordTurnTrace('model.transport', { attempt: attempt + 1, streaming: true });
    const budget = await beginAssignmentModelCall(JSON.parse(String(init.body)), maxOutputTokens);
    const controller = new AbortController();
    const headersTimeout = setTimeout(() => {
      controller.abort(new Error('The model endpoint did not send response headers within 30 seconds'));
    }, AI_RESPONSE_HEADERS_TIMEOUT_MS);
    try {
      const response = await withTurnSpan('model.response_headers', 'transport', () =>
        fetch(url, { ...init, signal: AbortSignal.any([signal, controller.signal, ...(budget ? [budget.signal] : [])]) }),
      { attempt: attempt + 1, streaming: true });
      clearTimeout(headersTimeout);
      return { response, budget };
    } catch (error) {
      clearTimeout(headersTimeout);
      await budget?.finish(undefined);
      if (budget?.signal.aborted) throw budget.signal.reason;
      if (signal.aborted) throw error;
      const code = transportCode(error);
      const stalled = controller.signal.aborted;
      const retryable = stalled || code !== undefined && [
        'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET',
        'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN',
      ].includes(code);
      console.warn('[ai] Model connection failed before response headers', {
        attempt: attempt + 1, code: stalled ? 'AI_HEADERS_TIMEOUT' : code ?? 'UNKNOWN_TRANSPORT_ERROR',
        retrying: retryable && attempt === 0,
      });
      if (!retryable || attempt > 0) {
        const failure = new Error(stalled
          ? 'The model endpoint did not respond within 30 seconds'
          : `Model connection failed${code !== undefined ? ` (${code})` : ''}`, { cause: error });
        throw failure;
      }
      onActivity?.('Reconnecting to the model after a connection problem');
    }
  }
}

/** A single tool call the model wants the caller to execute. */
export interface LlmToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** Validate the entire batch before its first action can run, including a truncated last call. */
function completeToolBatch(calls: LlmToolCall[]): boolean {
  const ids = new Set<string>();
  return Array.isArray(calls) && calls.every(call => {
    if (call?.type !== 'function' || typeof call.id !== 'string' || !call.id.trim() || ids.has(call.id)
      || typeof call.function?.name !== 'string' || !call.function.name.trim() || typeof call.function.arguments !== 'string') return false;
    ids.add(call.id);
    try {
      const args: unknown = JSON.parse(call.function.arguments);
      return args !== null && typeof args === 'object' && !Array.isArray(args);
    } catch (error) {
      if (error instanceof SyntaxError) return false;
      throw error;
    }
  });
}

/** OpenAI/Azure AI Foundry function-calling tool definition. */
export interface LlmToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmJsonSchema {
  name: string;
  schema: Record<string, unknown>;
}

/** Tool-selection mode accepted by Azure OpenAI chat completions. */
export type LlmToolChoice =
  | 'auto'
  | 'none'
  | { type: 'function'; function: { name: string } };

/**
 * Message shape used internally for tool-calling turns — a superset of
 * ConversationMessage that also allows assistant tool_calls and tool results.
 */
/** A user message can carry pictures (e.g. a screenshot being reviewed) alongside its text. */
export type LlmContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };

export type LlmMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | LlmContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

interface ChatCompletionResponse {
  choices: Array<{
    message: { role: string; content: string | null; tool_calls?: LlmToolCall[] };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number; completion_tokens: number; total_tokens: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  } | undefined;
}

/**
 * Azure AI Foundry client for GPT-4o, GPT-4o mini, and GPT-5.5.
 * All AI usage billed against MSDN credits via Azure AI Foundry endpoint(s).
 * GPT-5.5 is served from a separate Foundry resource (see env.ts) — it needs
 * its own endpoint/key, not just a different deployment name on the main one.
 * No Anthropic API — Azure AI Foundry only.
 */
export class FoundryClient {
  private context: { persona?: string | undefined; sessionId?: string | undefined } = {};

  /** `feature` names what the calls are for ('decisions', 'article-scoring', …) in the usage log. */
  constructor(private readonly feature = 'unlabelled') {}

  /** A copy of this client whose calls are logged against a persona and chat. */
  public scoped(context: { persona?: string | undefined; sessionId?: string | undefined }): FoundryClient {
    return Object.assign(Object.create(this) as FoundryClient, { context });
  }

  private logCall(
    model: AiModel | 'bulk', deployment: string, api: 'chat' | 'responses', startedAt: number,
    usage: TokenUsage | undefined, error?: unknown,
  ): void {
    recordAiUsage({
      feature: this.feature, persona: this.context.persona, sessionId: this.context.sessionId,
      slot: model, deployment, api, durationMs: Date.now() - startedAt, ok: error === undefined,
      error: error === undefined ? undefined : error instanceof AiStoppedError ? 'Cancelled: Stopped'
        : error instanceof Error ? error.message : String(error),
      ...usage,
    });
  }

  /** Every model call is traced in the turn and recorded permanently in the learning ledger. */
  private traced<T>(deployment: string, api: string, body: unknown, run: () => Promise<T>): Promise<T> {
    return traceModelCall(this.feature, deployment, api, body, run, this.context);
  }

  public reviewContextTokens(model: AiModel, route?: ModelRoute): number {
    return reviewContextTokens(route?.deployment ?? this.getDeployment(model));
  }

  /** Context window of the deployment chatBulk actually calls, including its gpt-4o mini fallback. */
  public bulkContextTokens(): number {
    const configured = (env.AZURE_OPENAI_ENDPOINT_GPT54 ?? '') !== '' && (env.AZURE_OPENAI_API_KEY_GPT54 ?? '') !== '';
    return reviewContextTokens(configured ? env.AZURE_OPENAI_DEPLOYMENT_SCREEN_READ ?? 'gpt-5.4' : this.getDeployment('light'));
  }

  private getDeployment(model: AiModel): string {
    if (model === 'standard') return env.AZURE_OPENAI_DEPLOYMENT_GPT4O;
    if (model === 'reasoning') return env.AZURE_OPENAI_DEPLOYMENT_GPT54;
    return env.AZURE_OPENAI_DEPLOYMENT_GPT4O_MINI;
  }

  /** Resolves the endpoint + api key to use for a given model — gpt-5.4 can live on a separate resource. */
  private getConnection(model: AiModel): { endpoint: string | undefined; apiKey: string | undefined } {
    if (model === 'standard' && env.AZURE_OPENAI_ENDPOINT_STANDARD) {
      return { endpoint: env.AZURE_OPENAI_ENDPOINT_STANDARD, apiKey: env.AZURE_OPENAI_API_KEY_STANDARD };
    }
    if (model === 'reasoning' && env.AZURE_OPENAI_ENDPOINT_GPT54) {
      return { endpoint: env.AZURE_OPENAI_ENDPOINT_GPT54, apiKey: env.AZURE_OPENAI_API_KEY_GPT54 };
    }
    return { endpoint: env.AZURE_OPENAI_ENDPOINT, apiKey: env.AZURE_OPENAI_API_KEY };
  }

  /** Only the light slot (small background calls) gets the short timeout; chat and reasoning replies can run long — see constants.ts. */
  private getDefaultTimeoutMs(model: AiModel): number {
    return model === 'light' ? AI_REQUEST_TIMEOUT_MS : AI_REASONING_MODEL_REQUEST_TIMEOUT_MS;
  }

  /**
   * Sends a chat completion request to Azure AI Foundry.
   * @param model GPT-4o for complex reasoning; GPT-4o mini for lightweight tasks.
   * @param messages Full conversation message array.
   * @param maxTokens Optional override.
   */
  public async chat(
    model: AiModel,
    messages: ConversationMessage[],
    maxTokens = AI_DEFAULT_MAX_TOKENS,
    timeoutMs?: number,
    signal?: AbortSignal,
    jsonSchema?: LlmJsonSchema,
    route?: ModelRoute,
  ): Promise<string> {
    const data = await this.request(model, messages, undefined, maxTokens, 'auto', timeoutMs, jsonSchema, signal, route);
    if (data.choices[0]?.finish_reason === 'length') throw new AiOutputLimitError();
    if (data.choices[0]?.finish_reason !== 'stop') throw new AiError('AI response was incomplete or refused');
    const content = data.choices[0]?.message.content;

    if (!content) {
      throw new AiError('Empty response from AI model');
    }

    return content;
  }

  /**
   * Background and bulk work (article triage, deep dives): runs on the separate GPT-5.4
   * resource, which has its own, much larger quota — gpt-4o and gpt-4o mini are one shared
   * deployment limited to 50,000 tokens a minute, which live chat also depends on, so bulk
   * jobs must never run there. Falls back to gpt-4o mini where that resource isn't configured,
   * unless the caller requires the dedicated route.
   */
  public async chatBulk(
    messages: ConversationMessage[],
    maxTokens = 1_500,
    timeoutMs = 120_000,
    /** More effort for work where quality matters (a spec); reasoning tokens count against maxTokens. */
    reasoningEffort: 'low' | 'medium' | 'high' = 'low',
    jsonSchema?: LlmJsonSchema,
    callerSignal?: AbortSignal,
    options: { requireDedicatedRoute?: boolean } = {},
  ): Promise<string> {
    callerSignal = attemptSignal(callerSignal);
    const endpoint = env.AZURE_OPENAI_ENDPOINT_GPT54;
    const apiKey = env.AZURE_OPENAI_API_KEY_GPT54;
    if (endpoint === undefined || endpoint === '' || apiKey === undefined || apiKey === '') {
      if (options.requireDedicatedRoute) {
        throw new ConfigurationError('AZURE_OPENAI_ENDPOINT_GPT54 and AZURE_OPENAI_API_KEY_GPT54 for dedicated bulk generation. Light-model fallback is disabled for this request.');
      }
      if (jsonSchema !== undefined) {
        const data = await this.request('light', messages, undefined, maxTokens, 'auto', timeoutMs, jsonSchema, callerSignal);
        if (data.choices[0]?.finish_reason === 'length') throw new AiOutputLimitError();
        if (data.choices[0]?.finish_reason !== 'stop' || !data.choices[0].message.content) throw new AiError('Structured bulk extraction was incomplete or refused');
        return data.choices[0].message.content;
      }
      return this.chat('light', messages, maxTokens, timeoutMs, callerSignal);
    }
    messages = await withAgentLessons(this.feature, messages);
    const deployment = env.AZURE_OPENAI_DEPLOYMENT_SCREEN_READ ?? 'gpt-5.4';
    const startedAt = Date.now();
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = callerSignal ? AbortSignal.any([timeout, callerSignal]) : timeout;
    let usage: TokenUsage | undefined;
    let response: Response;
    let budget: AssignmentModelCall | undefined;
    try {
      signal.throwIfAborted();
      const url = `${endpoint}/openai/deployments/${deployment}/chat/completions?api-version=${env.AZURE_OPENAI_API_VERSION}`;
      const options = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
        body: JSON.stringify({ messages, max_completion_tokens: maxTokens, reasoning_effort: reasoningEffort,
          ...(jsonSchema !== undefined && { response_format: { type: 'json_schema', json_schema: { ...jsonSchema, strict: true } } }) }),
        signal,
      } as const;
      budget = await beginAssignmentModelCall(JSON.parse(options.body), maxTokens);
      const boundedOptions = budget ? { ...options, signal: AbortSignal.any([signal, budget.signal]) } : options;
      const data = await this.traced(deployment, 'chat', JSON.parse(options.body), async () => {
      if (timeoutMs > NATIVE_FETCH_HEADERS_TIMEOUT_MS) {
        // Native fetch has a separate five-minute headers deadline; AbortSignal alone cannot extend it.
        const result = await requestHttp(url, { ...boundedOptions, headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
        response = new Response(await result.body.text(), { status: result.statusCode, statusText: STATUS_CODES[result.statusCode] ?? '' });
      } else {
        response = await fetch(url, boundedOptions);
      }
      if (!response.ok) {
        throw new AiError(`${response.status.toString()} ${response.statusText}: ${(await response.text()).slice(0, MAX_ERROR_DETAILS_CHARS)}`);
      }
      return await response.json() as ChatCompletionResponse;
      });
      usage = tokenUsageFrom(data.usage);
      const content = data.choices[0]?.message.content;
      if (data.choices[0]?.finish_reason === 'length') throw new AiOutputLimitError();
      if (data.choices[0]?.finish_reason !== 'stop') throw new AiError('Bulk response was incomplete or refused');
      if (!content) throw new AiError('Empty response from the bulk model');
      this.logCall('bulk', deployment, 'chat', startedAt, usage);
      return content;
    } catch (err) {
      const code = transportCode(err);
      const isTimeout = signal.aborted || err instanceof Error && err.name === 'TimeoutError'
        || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT';
      const failure = callerSignal?.aborted ? stoppedReason(callerSignal) : budget?.signal.aborted ? stoppedReason(budget.signal) : err instanceof KnowledgeHubError ? err
        : isTimeout ? new AiTimeoutError(`Bulk request timed out after ${timeoutMs.toString()}ms${code ? ` (${code})` : ''}`)
        : new AiError(`Bulk request failed: ${err instanceof Error ? err.message : String(err)}${code ? ` (${code})` : ''}`);
      this.logCall('bulk', deployment, 'chat', startedAt, usage, failure);
      throw failure;
    } finally { await budget?.finish(usage); }
  }

  /**
   * Sends a chat completion request that may invoke tools (function calling).
   * Returns the assistant's text (may be null when the model only wants to
   * call tools) plus any requested tool calls — the caller is responsible for
   * executing them and feeding results back via a `tool` role message.
   */
  public async chatWithTools(
    model: AiModel,
    messages: LlmMessage[],
    tools: LlmToolDefinition[],
    maxTokens = AI_DEFAULT_MAX_TOKENS,
    toolChoice: LlmToolChoice = 'auto',
    timeoutMs?: number,
    signal?: AbortSignal,
    route?: ModelRoute,
  ): Promise<{ content: string | null; toolCalls: LlmToolCall[]; finishReason: string | undefined; usage?: TokenUsage | undefined }> {
    const data = await this.request(model, messages, tools, maxTokens, toolChoice, timeoutMs, undefined, signal, route);
    const message = data.choices[0]?.message;
    const usage = tokenUsageFrom(data.usage);

    if (!message) {
      throw new AiError('Empty response from AI model');
    }

    const toolCalls = message.tool_calls ?? [];
    const finishReason = data.choices[0]?.finish_reason;
    if (!completeToolBatch(toolCalls) || toolCalls.length && finishReason !== 'tool_calls') {
      await recordTurnTrace('model.partial', { feature: this.feature, toolCalls, incomplete: true });
      return { content: null, toolCalls: [], finishReason: finishReason === 'length' ? 'length' : 'error', usage };
    }
    return { content: message.content ?? null, toolCalls, finishReason, usage };
  }

  /**
   * Streaming version of chatWithTools: visible text is passed to onDelta as
   * it's written; resolves with the same result once the round ends.
   * `signal` lets the caller stop the request (the Stop button).
   */
  public async chatWithToolsStream(
    model: AiModel,
    messages: LlmMessage[],
    tools: LlmToolDefinition[],
    maxTokens: number,
    toolChoice: LlmToolChoice,
    timeoutMs: number,
    onDelta: (text: string) => void,
    signal?: AbortSignal,
    /** Another deployment on the reasoning endpoint (e.g. "Ask another model"). */
    route?: ModelRoute,
    /** Responses API only: built-in tools (e.g. code_interpreter) and progress lines for them. */
    extras: { builtInTools?: Array<Record<string, unknown>>; onActivity?: (line: string) => void } = {},
  ): Promise<{ content: string | null; toolCalls: LlmToolCall[]; finishReason: string | undefined; usage?: TokenUsage | undefined }> {
    const startedAt = Date.now();
    signal = attemptSignal(signal);
    const deployment = route?.deployment ?? this.getDeployment(model);
    const api = model === 'reasoning' && (route?.api ?? env.AZURE_OPENAI_GPT54_API) === 'responses' ? 'responses' : 'chat';
    try {
      const { usage, ...result } = await this.streamRound(model, messages, tools, maxTokens, toolChoice, timeoutMs, onDelta, signal, route, extras);
      this.logCall(model, deployment, api, startedAt, usage);
      return { ...result, usage };
    } catch (err) {
      this.logCall(model, deployment, api, startedAt, undefined, err);
      throw err;
    }
  }

  private async streamRound(
    model: AiModel,
    messages: LlmMessage[],
    tools: LlmToolDefinition[],
    maxTokens: number,
    toolChoice: LlmToolChoice,
    timeoutMs: number,
    onDelta: (text: string) => void,
    signal?: AbortSignal,
    /** Another deployment on the reasoning endpoint (e.g. "Ask another model"). */
    route?: ModelRoute,
    /** Responses API only: built-in tools (e.g. code_interpreter) and progress lines for them. */
    extras: { builtInTools?: Array<Record<string, unknown>>; onActivity?: (line: string) => void } = {},
  ): Promise<{ content: string | null; toolCalls: LlmToolCall[]; finishReason: string | undefined; usage: TokenUsage | undefined }> {
    if (currentAgentAttempt()?.assignmentId && extras.builtInTools?.length) {
      throw new ValidationError('This assignment has no approved budget for provider-managed tool execution.');
    }
    messages = await withAgentLessons(this.feature, messages);
    const deployment = route?.deployment ?? this.getDeployment(model);
    const { endpoint, apiKey } = this.getConnection(model);
    const viaResponses = model === 'reasoning' && (route?.api ?? env.AZURE_OPENAI_GPT54_API) === 'responses';
    const url = viaResponses
      ? `${endpoint}/openai/v1/responses`
      : `${endpoint}/openai/deployments/${deployment}/chat/completions?api-version=${env.AZURE_OPENAI_API_VERSION}`;
    const effort = this.chatReasoning(tools, deployment);
    if (effort !== undefined) maxTokens += CHAT_REASONING_HEADROOM_TOKENS;
    const body = viaResponses
      ? { ...responsesBody(deployment, messages, tools, maxTokens, toolChoice, extras.builtInTools), ...(effort !== undefined && { reasoning: { effort } }), stream: true }
      : {
          messages,
          max_completion_tokens: maxTokens,
          // These models accept temperature only with reasoning off.
          ...(effort !== undefined ? { reasoning_effort: effort } : this.supportsCustomTemperature(model) && { temperature: 0.7 }),
          ...(tools.length > 0 && { tools, tool_choice: toolChoice }),
          stream: true,
          stream_options: { include_usage: true },
        };
    return this.traced(deployment, viaResponses ? 'responses' : 'chat', body, async () => {
    const timeout = AbortSignal.timeout(timeoutMs);

    let response: Response;
    let budget: AssignmentModelCall | undefined;
    try {
      const opened = await fetchModelStream(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey !== undefined && { 'api-key': apiKey }),
        } as Record<string, string>,
        body: JSON.stringify(body),
      }, signal !== undefined ? AbortSignal.any([timeout, signal]) : timeout, maxTokens, extras.onActivity);
      response = opened.response;
      budget = opened.budget;
    } catch (err) {
      throw streamError(model, err, timeoutMs, signal);
    }
    let content = '';
    let usage: TokenUsage | undefined;
    let finishReason: string | undefined;
    const toolCalls: LlmToolCall[] = [];
    const partialCalls = new Map<number, LlmToolCall>();
    const handle = (data: string): void => {
      if (data === '[DONE]') return;
      const evt = JSON.parse(data) as Record<string, unknown>;
      if (!viaResponses && typeof evt['usage'] === 'object' && evt['usage'] !== null) usage = tokenUsageFrom(evt['usage'] as Record<string, unknown>);
      if (viaResponses) {
        const type = evt['type'] as string | undefined;
        if (type === 'response.output_text.delta') {
          const delta = String(evt['delta'] ?? '');
          content += delta;
          if (delta !== '') onDelta(delta);
        } else if (type === 'response.output_item.done') {
          const item = evt['item'] as { type?: string; call_id?: string; name?: string; arguments?: string } | undefined;
          if (item?.type === 'function_call') {
            toolCalls.push({ id: item.call_id ?? '', type: 'function', function: { name: item.name ?? '', arguments: item.arguments ?? '' } });
          }
        } else if (type === 'response.code_interpreter_call.in_progress') {
          extras.onActivity?.('Running a calculation on the spreadsheet');
        } else if (type === 'response.completed' || type === 'response.incomplete') {
          const r = evt['response'] as { status?: string; incomplete_details?: { reason?: string } | null; usage?: Record<string, unknown> } | undefined;
          if (r?.usage !== undefined) usage = tokenUsageFrom(r.usage);
          finishReason = type === 'response.completed' && r?.status === 'completed' ? 'stop'
            : r?.incomplete_details?.reason === 'max_output_tokens' ? 'length' : 'error';
        } else if (type === 'response.failed' || type === 'error') {
          throw new AiError(`Model stream failed: ${data.slice(0, 500)}`);
        }
        return;
      }
      const choice = (evt['choices'] as Array<{ delta?: { content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> }; finish_reason?: string | null }> | undefined)?.[0];
      if (choice === undefined) return; // e.g. the content-filter preamble
      const delta = choice.delta?.content ?? '';
      if (delta !== '') {
        content += delta;
        onDelta(delta);
      }
      for (const tc of choice.delta?.tool_calls ?? []) {
        const call = partialCalls.get(tc.index) ?? { id: '', type: 'function' as const, function: { name: '', arguments: '' } };
        if (tc.id !== undefined) call.id = tc.id;
        if (tc.function?.name !== undefined) call.function.name += tc.function.name;
        if (tc.function?.arguments !== undefined) call.function.arguments += tc.function.arguments;
        partialCalls.set(tc.index, call);
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    };

    try {
      if (!response.ok || response.body === null) {
        const text = await response.text();
        throw new AiError(`${response.status} ${response.statusText}: ${text}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
        let sep: number;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
          if (data !== '') handle(data);
        }
      }
    } catch (err) {
      await recordTurnTrace('model.partial', { feature: this.feature, content, toolCalls,
        partialCalls: [...partialCalls.values()], incomplete: true });
      if (budget?.signal.aborted) throw budget.signal.reason;
      if (err instanceof KnowledgeHubError) throw err;
      throw streamError(model, err, timeoutMs, signal);
    } finally { await budget?.finish(usage); }

    // A socket can close cleanly in the middle of a tool request. Only a terminal provider event authorises dispatch.
    if (viaResponses && finishReason === 'stop' && toolCalls.length > 0) finishReason = 'tool_calls';
    toolCalls.push(...[...partialCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c));
    if (toolCalls.length && (finishReason !== 'tool_calls' || !completeToolBatch(toolCalls))) {
      await recordTurnTrace('model.partial', { feature: this.feature, content, toolCalls, incomplete: true });
      return { content: null, toolCalls: [], finishReason: finishReason === 'length' ? 'length' : 'error', usage };
    }
    return { content: content === '' ? null : content, toolCalls, finishReason, usage };
    });
  }

  /**
   * Reasoning-family models (currently gpt-5.4) reject any `temperature`
   * value other than the API default of 1 — Azure returns a 400
   * "Unsupported value" error if we send 0.7 like we do for gpt-4o/gpt-4o
   * mini. Omit the field entirely for those models instead of sending it.
   */
  private supportsCustomTemperature(model: AiModel): boolean {
    return model !== 'reasoning';
  }

  /** Reasoning effort for Athena chat's tool rounds; gpt-4-family deployments don't accept it. */
  private chatReasoning(tools: unknown[] | undefined, deployment: string): typeof CHAT_REASONING_EFFORT | undefined {
    return this.feature === 'chat' && tools !== undefined && !/^gpt-4/i.test(deployment) ? CHAT_REASONING_EFFORT : undefined;
  }

  private async request(
    model: AiModel,
    messages: ConversationMessage[] | LlmMessage[],
    tools: LlmToolDefinition[] | undefined,
    maxTokens: number,
    toolChoice: LlmToolChoice = 'auto',
    timeoutMsOverride?: number,
    jsonSchema?: LlmJsonSchema,
    signal?: AbortSignal,
    route?: ModelRoute,
  ): Promise<ChatCompletionResponse> {
    signal = attemptSignal(signal);
    messages = await withAgentLessons(this.feature, messages);
    const startedAt = Date.now();
    const deployment = route?.deployment ?? this.getDeployment(model);
    const api = model === 'reasoning' && (route?.api ?? env.AZURE_OPENAI_GPT54_API) === 'responses' ? 'responses' : 'chat';
    if (this.chatReasoning(tools, deployment)) maxTokens += CHAT_REASONING_HEADROOM_TOKENS;
    let usage: TokenUsage | undefined;
    let budget: AssignmentModelCall | undefined;
    try {
      signal?.throwIfAborted();
      budget = await beginAssignmentModelCall({ messages, tools, jsonSchema, toolChoice }, maxTokens);
      const boundedSignal = budget ? AbortSignal.any([budget.signal, ...(signal ? [signal] : [])]) : signal;
      const data = await this.requestRaw(model, messages, tools, maxTokens, toolChoice, timeoutMsOverride, jsonSchema, boundedSignal, route);
      usage = tokenUsageFrom(data.usage);
      if (tools === undefined) {
        if (data.choices[0]?.finish_reason === 'length') throw new AiOutputLimitError();
        if (data.choices[0]?.finish_reason !== 'stop' || !data.choices[0]?.message.content) {
          throw new AiError('AI response was empty, incomplete or refused');
        }
      }
      this.logCall(model, deployment, api, startedAt, usage);
      return data;
    } catch (err) {
      const failure: unknown = signal?.aborted ? stoppedReason(signal) : budget?.signal.aborted ? stoppedReason(budget.signal) : err;
      this.logCall(model, deployment, api, startedAt, usage, failure);
      throw failure;
    } finally { await budget?.finish(usage); }
  }

  private async requestRaw(
    model: AiModel,
    messages: ConversationMessage[] | LlmMessage[],
    tools: LlmToolDefinition[] | undefined,
    maxTokens: number,
    toolChoice: LlmToolChoice = 'auto',
    timeoutMsOverride?: number,
    jsonSchema?: LlmJsonSchema,
    signal?: AbortSignal,
    route?: ModelRoute,
  ): Promise<ChatCompletionResponse> {
    const deployment = route?.deployment ?? this.getDeployment(model);
    const { endpoint, apiKey } = this.getConnection(model);
    const timeoutMs = timeoutMsOverride ?? this.getDefaultTimeoutMs(model);
    if (model === 'reasoning' && (route?.api ?? env.AZURE_OPENAI_GPT54_API) === 'responses') {
      return this.requestViaResponses(model, deployment, endpoint, apiKey, messages, tools, maxTokens, toolChoice, timeoutMs, signal, jsonSchema, route?.effort);
    }
    const url = `${endpoint}/openai/deployments/${deployment}/chat/completions?api-version=${env.AZURE_OPENAI_API_VERSION}`;
    const effort = this.chatReasoning(tools, deployment);
    const body = {
      messages,
      max_completion_tokens: maxTokens,
      ...(jsonSchema !== undefined && { response_format: { type: 'json_schema', json_schema: { ...jsonSchema, strict: true } } }),
      // These models accept temperature only with reasoning off.
      ...(effort !== undefined
        ? { reasoning_effort: effort }
        : this.supportsCustomTemperature(model) && { temperature: jsonSchema !== undefined ? 0 : DEFAULT_CHAT_TEMPERATURE }),
      ...(tools !== undefined && tools.length > 0 && { tools, tool_choice: toolChoice }),
    };

    return this.traced(deployment, 'chat', body, async () => {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey !== undefined && { 'api-key': apiKey }),
        } as Record<string, string>,
        body: JSON.stringify(body),
        // Never hang forever — a slow/unreachable endpoint must not stall sync jobs.
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // AbortSignal.timeout() rejects with a raw DOMException, not an
      // AiError — left unwrapped it skipped our typed-error handling
      // entirely and only showed up in logs as "[Unhandled error]" with no
      // indication it was an AI timeout.
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      throw isTimeout
        ? new AiTimeoutError(`Request to ${model} timed out after ${timeoutMs}ms`)
        : new AiError(`Request to ${model} failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (!response.ok) {
      const text = await response.text();
      throw new AiError(`${response.status} ${response.statusText}: ${text}`);
    }


    return response.json() as Promise<ChatCompletionResponse>;
    });
  }

  /**
   * Same request via the Responses API, for deployments that only accept
   * function tools there (gpt-6-astra). Translates chat-completions messages
   * and tools in, and the output back into the chat-completions shape, so
   * callers are unchanged. Stateless: store=false, full history each turn.
   */
  private async requestViaResponses(
    model: AiModel,
    deployment: string,
    endpoint: string | undefined,
    apiKey: string | undefined,
    messages: ConversationMessage[] | LlmMessage[],
    tools: LlmToolDefinition[] | undefined,
    maxTokens: number,
    toolChoice: LlmToolChoice,
    timeoutMs: number,
    signal?: AbortSignal,
    jsonSchema?: LlmJsonSchema,
    routeEffort?: ModelRoute['effort'],
  ): Promise<ChatCompletionResponse> {
    const effort = routeEffort ?? this.chatReasoning(tools, deployment);
    const body = {
      ...responsesBody(deployment, messages, tools, maxTokens, toolChoice),
      ...(jsonSchema ? { text: { format: { type: 'json_schema', ...jsonSchema, strict: true } } } : {}),
      ...(effort !== undefined && { reasoning: { effort } }),
    };
    return this.traced(deployment, 'responses', body, async () => {
    let response: Response;
    try {
      const options = {
        method: 'POST' as const,
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey !== undefined && { 'api-key': apiKey }),
        } as Record<string, string>,
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      };
      const url = `${endpoint}/openai/v1/responses`;
      if (timeoutMs > NATIVE_FETCH_HEADERS_TIMEOUT_MS) {
        // Native fetch has a separate five-minute headers deadline; AbortSignal alone cannot extend it.
        const result = await requestHttp(url, { ...options, headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
        response = new Response(await result.body.text(), { status: result.statusCode, statusText: STATUS_CODES[result.statusCode] ?? '' });
      } else {
        response = await fetch(url, options);
      }
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      throw isTimeout
        ? new AiTimeoutError(`Request to ${model} timed out after ${timeoutMs}ms`)
        : new AiError(`Request to ${model} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!response.ok) {
      const text = await response.text();
      throw new AiError(`${response.status} ${response.statusText}: ${text}`);
    }

    const data = await response.json() as {
      status?: string;
      incomplete_details?: { reason?: string } | null;
      output?: Array<{ type: string; content?: Array<{ type: string; text?: string }>; call_id?: string; name?: string; arguments?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } };
    };
    const output = data.output ?? [];
    if (output.some(item => item.content?.some(part => part.type === 'refusal'))) {
      throw new AiError('AI response was incomplete or refused');
    }
    const text = output
      .filter((o) => o.type === 'message')
      .flatMap((o) => o.content ?? [])
      .filter((c) => c.type === 'output_text')
      .map((c) => c.text ?? '')
      .join('');
    const toolCalls: LlmToolCall[] = output
      .filter((o) => o.type === 'function_call')
      .map((o) => ({ id: o.call_id ?? '', type: 'function', function: { name: o.name ?? '', arguments: o.arguments ?? '' } }));
    const finishReason = data.status === 'completed' ? (toolCalls.length > 0 ? 'tool_calls' : 'stop')
      : data.status === 'incomplete' && data.incomplete_details?.reason === 'max_output_tokens' ? 'length' : 'error';
    return {
      choices: [{ message: { role: 'assistant', content: text === '' ? null : text, ...(finishReason === 'tool_calls' && { tool_calls: toolCalls }) }, finish_reason: finishReason }],
      usage: data.usage === undefined ? undefined : {
        prompt_tokens: data.usage.input_tokens ?? 0, completion_tokens: data.usage.output_tokens ?? 0, total_tokens: data.usage.total_tokens ?? 0,
        prompt_tokens_details: { cached_tokens: data.usage.input_tokens_details?.cached_tokens ?? 0 },
        completion_tokens_details: { reasoning_tokens: data.usage.output_tokens_details?.reasoning_tokens ?? 0 },
      },
    };
    });
  }
}

/** Thrown when the caller stopped the request (Stop button), as opposed to a failure. */
export class AiStoppedError extends AiError {
  constructor() { super('Stopped'); this.name = 'AiStoppedError'; }
}

function streamError(model: AiModel, err: unknown, timeoutMs: number, signal: AbortSignal | undefined): KnowledgeHubError {
  if (err instanceof KnowledgeHubError) return err;
  if (signal?.aborted === true) return new AiStoppedError();
  const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
  const code = transportCode(err);
  const error = new AiError(
    isTimeout
      ? `Request to ${model} timed out after ${timeoutMs.toString()}ms`
      : `Request to ${model} failed: ${err instanceof Error ? err.message : String(err)}${code !== undefined ? ` [${code}]` : ''}`,
  );
  error.cause = err;
  return error;
}

/** Chat-completions messages and tools translated into a Responses API request body. */
/** Adds the agent's approved lessons after its leading system instructions. */
async function withAgentLessons<T extends ConversationMessage[] | LlmMessage[]>(feature: string, messages: T): Promise<T> {
  const block = await agentLessonsBlock(currentAgent(feature));
  currentContextManifest()?.recordLessons(feature, block);
  if (block === '') return messages;
  const list = messages as Array<{ role: string }>;
  let at = 0;
  while (at < list.length && list[at]!.role === 'system') at++;
  return [...list.slice(0, at), { role: 'system', content: block }, ...list.slice(at)] as T;
}

function responsesBody(
  deployment: string,
  messages: ConversationMessage[] | LlmMessage[],
  tools: LlmToolDefinition[] | undefined,
  maxTokens: number,
  toolChoice: LlmToolChoice,
  builtInTools: Array<Record<string, unknown>> = [],
): Record<string, unknown> {
  const input: Array<Record<string, unknown>> = [];
  for (const m of messages as LlmMessage[]) {
    if (m.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: m.content });
    } else if (m.role === 'assistant') {
      if (m.content !== null && m.content !== '') input.push({ role: 'assistant', content: m.content });
      for (const call of m.tool_calls ?? []) {
        input.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments });
      }
    } else {
      input.push({
        role: m.role,
        content: typeof m.content === 'string'
          ? m.content
          : m.content.map((p) => (p.type === 'text'
            ? { type: 'input_text', text: p.text }
            : { type: 'input_image', image_url: p.image_url.url, detail: p.image_url.detail ?? 'high' })),
      });
    }
  }
  const functionTools = (tools ?? []).map((t) => ({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters, strict: false }));
  const allTools = [...functionTools, ...builtInTools];
  return {
    model: deployment,
    input,
    max_output_tokens: maxTokens,
    store: false,
    // Routes requests sharing the long stable instruction prefix to the same cache (verified on this deployment).
    prompt_cache_key: 'athena-chat',
    ...(allTools.length > 0 && {
      tools: allTools,
      tool_choice: toolChoice === 'auto' || toolChoice === 'none' || functionTools.length === 0 ? toolChoice === 'none' ? 'none' : 'auto' : { type: 'function', name: toolChoice.function.name },
    }),
  };
}

const foundryClients = new Map<string, FoundryClient>();

/** The shared client for a feature; `feature` is how its calls are labelled in the usage log. */
export function getFoundryClient(feature = 'unlabelled'): FoundryClient {
  let client = foundryClients.get(feature);
  if (!client) {
    client = new FoundryClient(feature);
    foundryClients.set(feature, client);
  }
  return client;
}
