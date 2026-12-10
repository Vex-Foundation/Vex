/**
 * The direct Gemini adapter: the Gemini Developer API through Google's
 * official SDK (`@google/genai`), behind the same `InferenceProvider`
 * contract as OpenRouter.
 *
 * WHAT IT DOES
 *   - Every call is one streamed `generateContent` request, sent ONCE
 *     (`client.ts`: one attempt, automatic continuation and automatic
 *     function calling off). The buffered calls collect the same stream.
 *   - Tools both ways, the system instruction, usage (cached and thought
 *     tokens), finish reasons (a safety stop is a clean answer), reasoning
 *     effort as the thinking configuration, and JSON-schema output
 *     (`params.ts`, `stream.ts`, `capabilities.ts`). Prompt caching is
 *     Gemini's implicit cache: the request keeps the stable prefix first and
 *     byte-identical, and `cachedContentTokenCount` is reported as cached.
 *   - Thought signatures are handed back within the tool loop (`replay.ts`),
 *     which Gemini 3 requires.
 *   - Window and price from the bundled models.dev snapshot (with Gemini
 *     Pro's long-context price above its threshold); the window falls back to
 *     the stored `AGENT_MODEL_CONTEXT_WINDOW`. A model the snapshot cannot
 *     price is UNPRICED: its cost is unknown (`totalCost: null`), never 0.
 *   - No balance read: the Gemini API has none.
 */

import type { GenerateContentParameters, GenerateContentResponse, GoogleGenAI } from "@google/genai";

import { NATIVE_PROVIDER_KEY_ENV } from "../../../lib/secret-keys.js";
import { loadEnvConfig, type EnvConfig } from "../config.js";
import { lookupModel, type KnownModel } from "../model-data/lookup.js";
import { collectResponse } from "../native/collect.js";
import { nativeRequestCost } from "../native/cost.js";
import { withDeadline } from "../native/fetch.js";
import type {
  InferenceConfig,
  InferenceProvider,
  InferenceRequestContext,
  InferenceResponse,
  InferenceUsage,
  ModelInfo,
  ProviderBalance,
  ProviderMessage,
  RequestBodyMeasureArgs,
  RequestCost,
  StreamChunk,
  ToolDefinition,
} from "../types.js";
import { geminiEffortSupport, geminiReasoningOf, type GeminiReasoning } from "./capabilities.js";
import { createGeminiClient, GEMINI_PROVIDER_NAME, type GeminiClientOptions } from "./client.js";
import { geminiError, geminiStreamCut } from "./errors.js";
import { buildGeminiRequest } from "./params.js";
import { createGeminiStreamMapper } from "./stream.js";

export const GEMINI_PROVIDER_ID = "gemini";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonSchemaOf(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value) || value.type !== "json_schema" || !isRecord(value.jsonSchema)) return undefined;
  const schema = value.jsonSchema.schema;
  return isRecord(schema) ? schema : undefined;
}

/**
 * Send one streamed `generateContent` request and yield its chunks. The
 * request is never resent; every failure becomes the lean error `errors.ts`
 * builds.
 */
export async function* streamGeminiContent(
  client: GoogleGenAI,
  apiKey: string,
  request: GenerateContentParameters,
  signal: AbortSignal | undefined,
  operation = "streaming generation",
): AsyncGenerator<StreamChunk> {
  const timed = withDeadline(signal);
  const failure = (err: unknown, streamOpened: boolean) =>
    geminiError(err, { operation, apiKey, callerSignal: signal, deadline: timed.deadline, streamOpened });
  const sent: GenerateContentParameters = {
    ...request,
    config: { ...request.config, abortSignal: timed.signal },
  };

  let stream: AsyncGenerator<GenerateContentResponse>;
  try {
    stream = await client.models.generateContentStream(sent);
  } catch (err) {
    throw failure(err, false);
  }
  const mapper = createGeminiStreamMapper();
  try {
    for await (const response of stream) {
      for (const chunk of mapper.map(response)) yield chunk;
    }
  } catch (err) {
    throw failure(err, true);
  }
  if (signal?.aborted === true || timed.deadline.aborted) throw failure(undefined, true);
  if (!mapper.outcome.completed) throw geminiStreamCut({ operation, apiKey });
  yield* mapper.finish();
}

export class GeminiProvider implements InferenceProvider {
  readonly id = GEMINI_PROVIDER_ID;
  readonly displayName = GEMINI_PROVIDER_NAME;

  private readonly env: EnvConfig;
  private readonly model: string;
  private readonly apiKey: string;
  private readonly client: GoogleGenAI;

  constructor(env: EnvConfig = loadEnvConfig(), options: GeminiClientOptions = {}) {
    if (env.agentProvider !== "gemini") {
      throw new Error("AGENT_PROVIDER=gemini is required for the Gemini provider");
    }
    if (env.nativeApiKey === null || env.nativeApiKey.length === 0) {
      // Names the vault key, never a value.
      throw new Error(`${NATIVE_PROVIDER_KEY_ENV.gemini} is required for Google Gemini`);
    }
    if (env.agentModel === null || env.agentModel.length === 0) {
      throw new Error("AGENT_MODEL is required for Google Gemini");
    }
    this.env = env;
    this.model = env.agentModel;
    this.apiKey = env.nativeApiKey;
    this.client = createGeminiClient(env.nativeApiKey, options);
  }

  private known(model: string): KnownModel | null {
    return lookupModel("gemini", model);
  }

  private reasoningOf(model: string): GeminiReasoning {
    return geminiReasoningOf(model, this.known(model)?.supportsReasoning ?? null);
  }

  private windowOf(model: string, known: KnownModel | null): number | null {
    return known?.contextWindow ?? (model === this.model ? this.env.modelContextWindow : null);
  }

  async loadConfig(options?: { readonly model?: string }): Promise<InferenceConfig | null> {
    const model = options?.model ?? this.model;
    const known = this.known(model);
    const window = this.windowOf(model, known);
    const price = known?.price ?? null;
    const maxOutput = known?.maxOutputTokens ?? null;
    const support = geminiEffortSupport(this.reasoningOf(model));
    return {
      provider: this.id,
      model,
      contextLimit: window !== null ? Math.min(window, this.env.contextLimit) : this.env.contextLimit,
      maxOutputTokens: this.env.maxOutputTokens,
      ...(maxOutput !== null && { modelMaxCompletionTokens: maxOutput }),
      ...this.env.streamBounds,
      inputPricePerM: price?.inputPerM ?? 0,
      outputPricePerM: price?.outputPerM ?? 0,
      priceCurrency: "USD",
      cachePricePerM: price?.cacheReadPerM ?? null,
      cacheWritePricePerM: price?.cacheWritePerM ?? null,
      reasoningPricePerM: null,
      supportsReasoningEffort: support !== null,
      reasoningSupport: support,
    };
  }

  async describeModel(model: string): Promise<ModelInfo | null> {
    const known = this.known(model);
    return {
      model,
      contextWindow: this.windowOf(model, known),
      maxOutputTokens: known?.maxOutputTokens ?? null,
      price: known?.price ?? null,
      supportsTools: known?.supportsTools ?? (model.startsWith("gemini-") ? true : null),
      supportsReasoning: this.reasoningOf(model).efforts.length > 0,
    };
  }

  measureRequestBodyBytes(args: RequestBodyMeasureArgs): number | null {
    try {
      const request = buildGeminiRequest({
        messages: args.messages,
        tools: args.tools,
        config: args.config,
        reasoning: this.reasoningOf(args.config.model),
      });
      return Buffer.byteLength(JSON.stringify(request), "utf8");
    } catch {
      return null;
    }
  }

  replaysReasoningFor(model: string): boolean {
    return model.startsWith("gemini-");
  }

  private request(
    messages: readonly ProviderMessage[],
    tools: readonly ToolDefinition[],
    config: InferenceConfig,
    jsonSchema?: Record<string, unknown>,
  ): GenerateContentParameters {
    return buildGeminiRequest({
      messages,
      tools,
      config,
      reasoning: this.reasoningOf(config.model),
      ...(jsonSchema !== undefined && { jsonSchema }),
    });
  }

  async chatCompletion(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    _context?: InferenceRequestContext,
    signal?: AbortSignal,
  ): Promise<InferenceResponse> {
    const request = this.request(messages, tools, config);
    return collectResponse(streamGeminiContent(this.client, this.apiKey, request, signal, "generation"), this.id);
  }

  async chatCompletionSimple(
    messages: ProviderMessage[],
    config: InferenceConfig,
    responseFormat?: unknown,
    signal?: AbortSignal,
  ): Promise<{ content: string; usage: InferenceUsage }> {
    const request = this.request(messages, [], config, jsonSchemaOf(responseFormat));
    const response = await collectResponse(
      streamGeminiContent(this.client, this.apiKey, request, signal, "generation"),
      this.id,
    );
    return { content: response.content ?? "", usage: response.usage };
  }

  async *chatCompletionStream(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    signal?: AbortSignal,
    _context?: InferenceRequestContext,
  ): AsyncGenerator<StreamChunk> {
    yield* streamGeminiContent(this.client, this.apiKey, this.request(messages, tools, config), signal);
  }

  async getBalance(): Promise<ProviderBalance | null> {
    return null;
  }

  calculateCost(usage: InferenceUsage, config: InferenceConfig): RequestCost {
    return nativeRequestCost(this.known(config.model), usage, config);
  }
}
