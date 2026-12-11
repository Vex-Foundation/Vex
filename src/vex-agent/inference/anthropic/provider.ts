/**
 * The direct Anthropic adapter: the Claude Messages API through the official
 * SDK (`@anthropic-ai/sdk`), behind the same `InferenceProvider` contract as
 * OpenRouter.
 *
 * WHAT IT DOES
 *   - Every call is a streamed Messages request, sent ONCE (`maxRetries: 0`,
 *     `client.ts`). The buffered calls (`chatCompletion`, the background
 *     `chatCompletionSimple`) collect the same stream, so a long answer never
 *     meets the SDK's non-streaming timeout and every path reads the API the
 *     same way.
 *   - Tools both ways, the system prompt, prompt caching on the stable prefix
 *     and the history tail, usage with cache reads and writes, stop reasons
 *     (a refusal is a clean answer), reasoning effort as adaptive thinking
 *     plus `output_config.effort`, and JSON-schema output where the model
 *     supports it (`params.ts`, `stream.ts`, `capabilities.ts`).
 *   - Window and price from the bundled models.dev snapshot; the window falls
 *     back to the Models API's `max_input_tokens`, then to the stored
 *     `AGENT_MODEL_CONTEXT_WINDOW`. A model the snapshot cannot price is
 *     UNPRICED: its cost is unknown (`totalCost: null`), never 0. Above a
 *     model's long-context threshold the snapshot's long-context price is
 *     used.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *   - No reasoning replay (`replaysReasoningFor` is false), the same as the
 *     shipped OpenRouter path: the engine rebuilds each request from its own
 *     tape and adds per-turn state, so a replayed thinking block would sit
 *     after an edited prefix, which the API's history check can refuse.
 *   - No server-side `fallbacks` and no refusal fallback: a turn is answered
 *     by the model the user picked, priced from that model's own row, and
 *     named as that model; a refusal is shown, never silently re-served by
 *     another model.
 *   - No balance read: the Claude API has none.
 */

import type Anthropic from "@anthropic-ai/sdk";

import { NATIVE_PROVIDER_KEY_ENV } from "../../../lib/secret-keys.js";
import { loadEnvConfig, type EnvConfig } from "../config.js";
import { lookupModel, type KnownModel } from "../model-data/lookup.js";
import { collectResponse } from "../native/collect.js";
import { withDeadline } from "../native/fetch.js";
import { nativeRequestCost } from "../native/cost.js";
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
import {
  anthropicEffortSupport,
  anthropicReasoningOf,
  NO_ANTHROPIC_REASONING,
  type AnthropicReasoning,
} from "./capabilities.js";
import { ANTHROPIC_PROVIDER_NAME, createAnthropicClient, type AnthropicClientOptions } from "./client.js";
import { anthropicError, anthropicStreamCut } from "./errors.js";
import { retrieveAnthropicModel } from "./models.js";
import { buildAnthropicBody, type AnthropicJsonSchemaFormat, type AnthropicStreamingBody } from "./params.js";
import { createAnthropicStreamMapper } from "./stream.js";

export const ANTHROPIC_PROVIDER_ID = "anthropic";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The contract's `unknown` structured-output argument, as a JSON schema when it is one. */
function jsonSchemaOf(value: unknown): AnthropicJsonSchemaFormat | undefined {
  if (!isRecord(value) || value.type !== "json_schema" || !isRecord(value.jsonSchema)) return undefined;
  const schema = value.jsonSchema.schema;
  return isRecord(schema) ? { schema } : undefined;
}

/**
 * Send one streamed Messages request and yield its chunks. The request is
 * never resent; every failure becomes the lean error `errors.ts` builds.
 */
export async function* streamAnthropicMessage(
  client: Anthropic,
  apiKey: string,
  body: AnthropicStreamingBody,
  signal: AbortSignal | undefined,
  operation = "streaming message",
): AsyncGenerator<StreamChunk> {
  const timed = withDeadline(signal);
  const failure = (err: unknown, streamOpened: boolean) =>
    anthropicError(err, { operation, apiKey, callerSignal: signal, deadline: timed.deadline, streamOpened });

  let stream: AsyncIterable<Anthropic.Messages.RawMessageStreamEvent>;
  try {
    stream = await client.messages.create(body, { signal: timed.signal });
  } catch (err) {
    throw failure(err, false);
  }
  const mapper = createAnthropicStreamMapper();
  try {
    for await (const event of stream) {
      for (const chunk of mapper.map(event)) yield chunk;
    }
  } catch (err) {
    throw failure(err, true);
  }
  // The SDK ends the iteration quietly when the signal aborts it.
  if (signal?.aborted === true || timed.deadline.aborted) throw failure(undefined, true);
  if (!mapper.outcome.completed) throw anthropicStreamCut({ operation, apiKey });
}

export class AnthropicProvider implements InferenceProvider {
  readonly id = ANTHROPIC_PROVIDER_ID;
  readonly displayName = ANTHROPIC_PROVIDER_NAME;

  private readonly env: EnvConfig;
  private readonly model: string;
  private readonly apiKey: string;
  private readonly client: Anthropic;

  constructor(env: EnvConfig = loadEnvConfig(), options: AnthropicClientOptions = {}) {
    if (env.agentProvider !== "anthropic") {
      throw new Error("AGENT_PROVIDER=anthropic is required for the Anthropic provider");
    }
    if (env.nativeApiKey === null || env.nativeApiKey.length === 0) {
      // Names the vault key, never a value.
      throw new Error(`${NATIVE_PROVIDER_KEY_ENV.anthropic} is required for Anthropic`);
    }
    if (env.agentModel === null || env.agentModel.length === 0) {
      throw new Error("AGENT_MODEL is required for Anthropic");
    }
    this.env = env;
    this.model = env.agentModel;
    this.apiKey = env.nativeApiKey;
    this.client = createAnthropicClient(env.nativeApiKey, options);
  }

  private known(model: string): KnownModel | null {
    return lookupModel("anthropic", model);
  }

  private async info(model: string): Promise<Anthropic.Models.ModelInfo | null> {
    return retrieveAnthropicModel(this.client, model);
  }

  private async reasoningOf(model: string): Promise<AnthropicReasoning> {
    const info = await this.info(model);
    return info === null ? NO_ANTHROPIC_REASONING : anthropicReasoningOf(info);
  }

  async loadConfig(options?: { readonly model?: string }): Promise<InferenceConfig | null> {
    const model = options?.model ?? this.model;
    const known = this.known(model);
    const info = await this.info(model);
    const reasoning = info === null ? NO_ANTHROPIC_REASONING : anthropicReasoningOf(info);
    const listedWindow: number | null = info === null ? null : info.max_input_tokens;
    const ownWindow = model === this.model ? this.env.modelContextWindow : null;
    const window = known?.contextWindow ?? listedWindow ?? ownWindow;
    const maxOutput = known?.maxOutputTokens ?? info?.max_tokens ?? null;
    const price = known?.price ?? null;
    const support = anthropicEffortSupport(reasoning);
    return {
      provider: this.id,
      model,
      contextLimit: window !== null ? Math.min(window, this.env.contextLimit) : this.env.contextLimit,
      maxOutputTokens: this.env.maxOutputTokens,
      ...(maxOutput !== null && { modelMaxCompletionTokens: maxOutput }),
      ...this.env.streamBounds,
      // An unpriced model's per-M fields are inert placeholders: `calculateCost`
      // asks the snapshot again and reports the cost as UNKNOWN, never as 0.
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
    const info = await this.info(model);
    const reasoning = info === null ? null : anthropicReasoningOf(info);
    return {
      model,
      contextWindow:
        known?.contextWindow ?? info?.max_input_tokens ?? (model === this.model ? this.env.modelContextWindow : null),
      maxOutputTokens: known?.maxOutputTokens ?? info?.max_tokens ?? null,
      price: known?.price ?? null,
      // Every Claude chat model takes client tools.
      supportsTools: known?.supportsTools ?? (info !== null ? true : null),
      supportsReasoning: reasoning !== null ? reasoning.efforts.length > 0 : known?.supportsReasoning ?? null,
    };
  }

  measureRequestBodyBytes(args: RequestBodyMeasureArgs): number | null {
    try {
      // The reasoning fields are a few bytes; the cached surface is not
      // awaited here (the measure is synchronous).
      const body = buildAnthropicBody({
        messages: args.messages,
        tools: args.tools,
        config: args.config,
        reasoning: NO_ANTHROPIC_REASONING,
      });
      return Buffer.byteLength(JSON.stringify(body), "utf8");
    } catch {
      return null;
    }
  }

  replaysReasoningFor(): boolean {
    return false;
  }

  private async body(
    messages: readonly ProviderMessage[],
    tools: readonly ToolDefinition[],
    config: InferenceConfig,
    jsonSchema?: AnthropicJsonSchemaFormat,
  ): Promise<AnthropicStreamingBody> {
    const reasoning = await this.reasoningOf(config.model);
    return buildAnthropicBody({
      messages,
      tools,
      config,
      reasoning,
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
    const body = await this.body(messages, tools, config);
    return collectResponse(streamAnthropicMessage(this.client, this.apiKey, body, signal, "message"), this.id);
  }

  async chatCompletionSimple(
    messages: ProviderMessage[],
    config: InferenceConfig,
    responseFormat?: unknown,
    signal?: AbortSignal,
  ): Promise<{ content: string; usage: InferenceUsage }> {
    const body = await this.body(messages, [], config, jsonSchemaOf(responseFormat));
    const response = await collectResponse(
      streamAnthropicMessage(this.client, this.apiKey, body, signal, "message"),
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
    const body = await this.body(messages, tools, config);
    yield* streamAnthropicMessage(this.client, this.apiKey, body, signal);
  }

  async getBalance(): Promise<ProviderBalance | null> {
    return null;
  }

  calculateCost(usage: InferenceUsage, config: InferenceConfig): RequestCost {
    return nativeRequestCost(this.known(config.model), usage, config);
  }
}
