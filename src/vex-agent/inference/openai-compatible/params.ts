/**
 * OpenAI-compatible request bodies.
 *
 * OpenRouter speaks the Chat Completions dialect, so the body is built with
 * the SAME message mapper (`openrouter/mappers.ts`: tool-call id repair,
 * orphaned tool-call synthesis) and serialised with the SAME wire schema the
 * OpenRouter SDK uses (`ChatRequest$outboundSchema`, camelCase in, snake_case
 * out). What differs is decided by the preset:
 *
 *   - the output cap's spelling (`max_tokens` or `max_completion_tokens`);
 *   - the structured-output form (`json_schema`, or downgraded to
 *     `json_object` where the endpoint only knows that);
 *   - whether a stream asks for its usage chunk;
 *   - extra body fields, which never override a field set here.
 *
 * OpenRouter-only levers never reach another vendor: no `provider` routing
 * preferences, no sticky `session_id`, no `plugins`/`models`/`route`, no
 * OpenRouter-shaped `reasoning` object, no cache-control markup and no
 * reasoning replay. The explicit reasoning effort, when the model takes one,
 * is sent as the standard top-level `reasoning_effort`.
 */

import {
  ChatRequest$outboundSchema,
  type ChatRequest,
} from "@openrouter/sdk/models/chatrequest.js";

import { mapMessages } from "../openrouter/mappers.js";
import { requestedReasoningEffort } from "../reasoning-effort.js";
import { normalizeToolSchemaForProvider } from "../schema-normalizer.js";
import type { InferenceConfig, ProviderMessage, ToolDefinition } from "../types.js";
import type { OpenAICompatiblePreset } from "./presets.js";

/**
 * Wire fields only OpenRouter understands. Removed after serialisation as a
 * second line of defence: nothing above sets them, and nothing may.
 */
const OPENROUTER_ONLY_FIELDS = [
  "provider",
  "session_id",
  "plugins",
  "models",
  "route",
  "transforms",
  "usage",
  "reasoning",
  "debug",
  "trace",
  "cache_control",
  "prompt_cache_options",
  "image_config",
  "stop_server_tools_when",
  "top_a",
  "min_p",
  "repetition_penalty",
] as const;

/** The structured-output request a background caller may pass. */
export type OpenAICompatibleResponseFormat = ChatRequest["responseFormat"];

export interface OpenAICompatibleBodyArgs {
  readonly preset: OpenAICompatiblePreset;
  readonly messages: ProviderMessage[];
  readonly tools: readonly ToolDefinition[];
  readonly config: InferenceConfig;
  readonly stream: boolean;
  readonly responseFormat?: OpenAICompatibleResponseFormat;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The JSON body for one Chat Completions request to `preset`'s endpoint.
 * Pure: the same arguments always give the same body.
 */
export function buildOpenAICompatibleBody(args: OpenAICompatibleBodyArgs): Record<string, unknown> {
  const { preset, config } = args;

  const request: ChatRequest = {
    model: config.model,
    // No cache breakpoints and no reasoning replay: both are OpenRouter
    // (and Anthropic-family) mechanisms this endpoint would reject or ignore.
    messages: mapMessages(args.messages, undefined, false),
    maxTokens: config.maxOutputTokens,
    stream: args.stream,
    ...(config.temperature !== undefined && { temperature: config.temperature }),
    ...(args.responseFormat !== undefined && { responseFormat: args.responseFormat }),
  };
  if (args.tools.length > 0) {
    request.tools = args.tools.map((tool) => ({
      type: "function" as const,
      function: {
        name: tool.function.name,
        description: tool.function.description,
        parameters: normalizeToolSchemaForProvider(tool.function.parameters),
      },
    }));
    request.toolChoice = "auto";
  }

  const wire: Record<string, unknown> = { ...ChatRequest$outboundSchema.parse(request) };
  for (const field of OPENROUTER_ONLY_FIELDS) delete wire[field];

  // The output cap under the name this endpoint reads.
  if (preset.maxTokensField === "max_completion_tokens") {
    wire.max_completion_tokens = wire.max_tokens;
    delete wire.max_tokens;
  }

  // Structured output the endpoint understands. `json_object` keeps the JSON
  // guarantee; the schema itself stays in the caller's prompt.
  if (preset.structuredOutput === "json_object" && isRecord(wire.response_format)) {
    if (wire.response_format.type === "json_schema") wire.response_format = { type: "json_object" };
  }

  const effort = requestedReasoningEffort(config);
  if (effort !== null) wire.reasoning_effort = effort;

  if (args.stream && preset.streamIncludeUsage) {
    wire.stream_options = { include_usage: true };
  }

  // Preset extras last, and only where nothing above set a value.
  for (const [key, value] of Object.entries(preset.extraBody)) {
    if (!(key in wire)) wire[key] = value;
  }
  return wire;
}
