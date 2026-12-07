/**
 * The OpenAI-compatible provider: any Chat Completions endpoint, chosen by a
 * preset (`presets.ts`), behind the same `InferenceProvider` contract as
 * OpenRouter.
 *
 * What it has, and what it deliberately lacks:
 *   - chat, stream, simple and structured calls, each sent ONCE through
 *     `transport.ts` (no retry after the request may have reached the vendor);
 *   - the request size the pre-inference ceiling needs, measured on the exact
 *     body `params.ts` builds;
 *   - NO session routing hook: there is one endpoint, so a session's config
 *     passes through unchanged;
 *   - NO reasoning replay and NO balance read: neither is part of the dialect;
 *   - window, price and tool support from the bundled, dated models.dev
 *     snapshot (`model-data/lookup.ts`); a model the snapshot does not know
 *     takes its window from `AGENT_MODEL_CONTEXT_WINDOW` and is UNPRICED: its
 *     cost is unknown (`totalCost: null`), never 0.
 *
 * Malformed tool calls: the buffered path drops a call whose id or name is
 * missing or whose arguments are not valid JSON, and counts it in
 * `malformedToolCallCount`, so the turn loop refuses the whole batch before
 * any dispatch (the same rule as OpenRouter). The streaming path hands the
 * raw deltas to the engine's stream consumer, which applies the same rule.
 */

import { loadEnvConfig, type EnvConfig } from "../config.js";
import { lookupModel, type KnownModel } from "../model-data/lookup.js";
import { computeRequestCost } from "../openrouter/cost.js";
import { boundedFinishReason, boundedGenerationId } from "../openrouter/provider-signals.js";
import { OPENAI_COMPATIBLE_KEY_ENV } from "../../../lib/secret-keys.js";
import logger from "@utils/logger.js";
import type {
  InferenceConfig,
  InferenceProvider,
  InferenceRequestContext,
  InferenceResponse,
  InferenceUsage,
  ModelInfo,
  ParsedToolCall,
  ProviderBalance,
  ProviderMessage,
  RequestBodyMeasureArgs,
  RequestCost,
  StreamChunk,
  ToolDefinition,
} from "../types.js";
import {
  buildOpenAICompatibleBody,
  type OpenAICompatibleResponseFormat,
} from "./params.js";
import { getOpenAICompatiblePreset, type OpenAICompatiblePreset } from "./presets.js";
import {
  postChatCompletion,
  streamChatCompletion,
  type OpenAICompatibleEndpoint,
} from "./transport.js";

export const OPENAI_COMPATIBLE_PROVIDER_ID = "openai-compatible";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** `usage` in the Chat Completions shape, read defensively. */
export function usageFromWire(raw: unknown): InferenceUsage {
  const usage = isRecord(raw) ? raw : {};
  const prompt = finiteNumber(usage.prompt_tokens) ?? 0;
  const completion = finiteNumber(usage.completion_tokens) ?? 0;
  const promptDetails = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  const completionDetails = isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : {};
  // DeepSeek reports cache hits as `prompt_cache_hit_tokens`.
  const cached = finiteNumber(promptDetails.cached_tokens) ?? finiteNumber(usage.prompt_cache_hit_tokens);
  const reasoning = finiteNumber(completionDetails.reasoning_tokens);
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: finiteNumber(usage.total_tokens) ?? prompt + completion,
    ...(cached !== undefined && { cachedTokens: cached }),
    ...(reasoning !== undefined && { reasoningTokens: reasoning }),
  };
}

/** The reasoning text a vendor puts beside the answer (`reasoning_content` or `reasoning`). */
function reasoningOf(message: Record<string, unknown>): string | undefined {
  return stringOf(message.reasoning_content) ?? stringOf(message.reasoning);
}

/**
 * A buffered Chat Completions body as an `InferenceResponse`. A tool call
 * with no id, no name or unparseable arguments is dropped and counted.
 */
export function responseFromWire(raw: unknown): InferenceResponse {
  const body = isRecord(raw) ? raw : {};
  const choices = Array.isArray(body.choices) ? body.choices : [];
  const choice: unknown = choices[0];
  const message = isRecord(choice) && isRecord(choice.message) ? choice.message : {};
  const usage = usageFromWire(body.usage);
  const finishReason = boundedFinishReason(isRecord(choice) ? choice.finish_reason : undefined);
  const generationId = boundedGenerationId(body.id);
  const reasoning = reasoningOf(message) ?? null;
  const content = stringOf(message.content);

  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const parsed: ParsedToolCall[] = [];
  let malformedToolCallCount = 0;
  for (const call of rawCalls) {
    const fn = isRecord(call) && isRecord(call.function) ? call.function : {};
    const id = isRecord(call) ? stringOf(call.id) ?? "" : "";
    const name = stringOf(fn.name) ?? "";
    const args = stringOf(fn.arguments) ?? "";
    let parsedArgs: unknown;
    try {
      parsedArgs = args.trim().length === 0 ? {} : JSON.parse(args);
    } catch {
      parsedArgs = undefined;
    }
    if (id.length === 0 || name.length === 0 || !isRecord(parsedArgs)) {
      malformedToolCallCount += 1;
      // Never log the arguments: they can carry addresses or amounts.
      logger.warn("inference.openai_compatible.malformed_tool_call", {
        name: name.slice(0, 64),
        argsLength: args.length,
        reason: id.length === 0 ? "missing_id" : name.length === 0 ? "missing_name" : "invalid_json",
      });
      continue;
    }
    parsed.push({ id, name, arguments: parsedArgs });
  }

  return {
    content: parsed.length > 0 ? content ?? null : content ?? "",
    toolCalls: parsed.length > 0 ? parsed : null,
    usage,
    reasoning,
    finishReason,
    generationId,
    malformedToolCallCount,
  };
}

/** One streamed Chat Completions chunk as the provider-neutral stream chunks. */
export function* streamChunksFromWire(
  raw: Record<string, unknown>,
  generationId: string | null,
): Generator<StreamChunk> {
  const choices = Array.isArray(raw.choices) ? raw.choices : [];
  const choice: unknown = choices[0];
  const delta = isRecord(choice) && isRecord(choice.delta) ? choice.delta : {};

  const text = stringOf(delta.content);
  if (text !== undefined && text.length > 0) yield { type: "content", text };

  const reasoning = reasoningOf(delta);
  if (reasoning !== undefined && reasoning.length > 0) yield { type: "reasoning", reasoningText: reasoning };

  if (Array.isArray(delta.tool_calls)) {
    for (const call of delta.tool_calls) {
      if (!isRecord(call)) continue;
      const index = typeof call.index === "number" && Number.isInteger(call.index) ? call.index : 0;
      const fn = isRecord(call.function) ? call.function : {};
      const id = stringOf(call.id);
      const name = stringOf(fn.name);
      const args = stringOf(fn.arguments);
      yield {
        type: "tool_call_delta",
        toolCallIndex: index,
        ...(id !== undefined && id.length > 0 && { toolCallId: id }),
        ...(name !== undefined && name.length > 0 && { toolCallName: name }),
        ...(args !== undefined && args.length > 0 && { toolCallArgsDelta: args }),
      };
    }
  }

  if (isRecord(raw.usage)) yield { type: "usage", usage: usageFromWire(raw.usage) };

  const finishReason = boundedFinishReason(isRecord(choice) ? choice.finish_reason : undefined);
  if (finishReason !== null) {
    yield { type: "done", finishReason, ...(generationId !== null && { generationId }) };
  }
}

/** Narrow the contract's `unknown` structured-output argument to a format the body accepts. */
function asResponseFormat(value: unknown): OpenAICompatibleResponseFormat {
  if (!isRecord(value)) return undefined;
  const type = value.type;
  if (type === "json_object") return { type: "json_object" };
  if (type === "json_schema" && isRecord(value.jsonSchema) && typeof value.jsonSchema.name === "string") {
    const schema = isRecord(value.jsonSchema.schema) ? value.jsonSchema.schema : undefined;
    const strict = typeof value.jsonSchema.strict === "boolean" ? value.jsonSchema.strict : undefined;
    return {
      type: "json_schema",
      jsonSchema: {
        name: value.jsonSchema.name,
        ...(schema !== undefined && { schema }),
        ...(strict !== undefined && { strict }),
      },
    };
  }
  return undefined;
}

export class OpenAICompatibleProvider implements InferenceProvider {
  readonly id = OPENAI_COMPATIBLE_PROVIDER_ID;
  readonly displayName: string;

  private readonly preset: OpenAICompatiblePreset;
  private readonly endpoint: OpenAICompatibleEndpoint;
  private readonly env: EnvConfig;
  private readonly model: string;

  constructor(env: EnvConfig = loadEnvConfig()) {
    if (env.agentProvider !== "openai-compatible" || env.providerPreset === null || env.baseUrl === null) {
      throw new Error("AGENT_PROVIDER=openai-compatible with a preset and an address is required");
    }
    const preset = getOpenAICompatiblePreset(env.providerPreset);
    if (preset.keyRequirement === "required" && env.openAICompatibleApiKey === null) {
      // Names the vault key, never a value.
      throw new Error(`${OPENAI_COMPATIBLE_KEY_ENV[preset.id]} is required for ${preset.displayName}`);
    }
    if (env.agentModel === null || env.agentModel.length === 0) {
      throw new Error(`AGENT_MODEL is required for ${preset.displayName}`);
    }
    this.preset = preset;
    this.displayName = preset.displayName;
    this.endpoint = { baseUrl: env.baseUrl, apiKey: env.openAICompatibleApiKey, providerName: preset.displayName };
    this.env = env;
    this.model = env.agentModel;
  }

  /** The snapshot's facts for `model`, or `null` when it is unknown. */
  private known(model: string): KnownModel | null {
    return lookupModel(this.preset.id, model);
  }

  /** The window the snapshot gives, else the user's for the configured model. */
  private windowOf(model: string, known: KnownModel | null): number | null {
    return known?.contextWindow ?? (model === this.model ? this.env.modelContextWindow : null);
  }

  async loadConfig(options?: { readonly model?: string }): Promise<InferenceConfig | null> {
    const model = options?.model ?? this.model;
    const known = this.known(model);
    const window = this.windowOf(model, known);
    const price = known?.price ?? null;
    const maxOutput = known?.maxOutputTokens ?? null;
    return {
      provider: this.id,
      model,
      // The model's real window, never above the operator's own limit.
      contextLimit: window !== null ? Math.min(window, this.env.contextLimit) : this.env.contextLimit,
      ...(this.env.temperature !== null && { temperature: this.env.temperature }),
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
      supportsReasoningEffort: known?.supportsReasoning === true,
    };
  }

  async describeModel(model: string): Promise<ModelInfo | null> {
    const known = this.known(model);
    return {
      model,
      contextWindow: this.windowOf(model, known),
      maxOutputTokens: known?.maxOutputTokens ?? null,
      price: known?.price ?? null,
      supportsTools: known?.supportsTools ?? null,
      supportsReasoning: known?.supportsReasoning ?? null,
    };
  }

  measureRequestBodyBytes(args: RequestBodyMeasureArgs): number | null {
    try {
      const body = buildOpenAICompatibleBody({
        preset: this.preset,
        messages: args.messages,
        tools: args.tools,
        config: args.config,
        stream: false,
      });
      return Buffer.byteLength(JSON.stringify(body), "utf8");
    } catch {
      return null;
    }
  }

  async chatCompletion(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    _context?: InferenceRequestContext,
    signal?: AbortSignal,
  ): Promise<InferenceResponse> {
    const body = buildOpenAICompatibleBody({ preset: this.preset, messages, tools, config, stream: false });
    return responseFromWire(await postChatCompletion(this.endpoint, body, signal));
  }

  async chatCompletionSimple(
    messages: ProviderMessage[],
    config: InferenceConfig,
    responseFormat?: unknown,
    signal?: AbortSignal,
  ): Promise<{ content: string; usage: InferenceUsage }> {
    const format = asResponseFormat(responseFormat);
    const body = buildOpenAICompatibleBody({
      preset: this.preset,
      messages,
      tools: [],
      config,
      stream: false,
      ...(format !== undefined && { responseFormat: format }),
    });
    const response = responseFromWire(await postChatCompletion(this.endpoint, body, signal));
    return { content: response.content ?? "", usage: response.usage };
  }

  async *chatCompletionStream(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    signal?: AbortSignal,
    _context?: InferenceRequestContext,
  ): AsyncGenerator<StreamChunk> {
    const body = buildOpenAICompatibleBody({ preset: this.preset, messages, tools, config, stream: true });
    let generationId: string | null = null;
    for await (const raw of streamChatCompletion(this.endpoint, body, signal)) {
      if (generationId === null) generationId = boundedGenerationId(raw.id);
      yield* streamChunksFromWire(raw, generationId);
    }
  }

  async getBalance(): Promise<ProviderBalance | null> {
    return null;
  }

  calculateCost(usage: InferenceUsage, config: InferenceConfig): RequestCost {
    // Priced only from the snapshot, never from the config's placeholders.
    const price = this.known(config.model)?.price ?? null;
    if (price === null) {
      return {
        totalCost: null,
        currency: config.priceCurrency,
        breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 },
      };
    }
    return computeRequestCost(usage, config);
  }
}
