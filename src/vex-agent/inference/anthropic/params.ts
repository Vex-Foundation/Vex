/**
 * The Anthropic Messages request body for one engine request. Pure: the same
 * arguments always give the same body.
 *
 *   - The leading system messages are the top-level `system` blocks; the
 *     static prefix carries a cache breakpoint (breakpoint A). A later system
 *     message (a mid-tape cue, the trailing turn state) is a user text block
 *     in place, so per-turn state never rewrites the cached prefix.
 *   - The history tail carries the second breakpoint (B). Two of the four
 *     breakpoints the API allows; a prefix too short to cache is ignored by
 *     the API, never refused.
 *   - Tool calls and results pair up in adjacent turns (`native/transcript.ts`);
 *     tool results open their user turn, text follows. Consecutive turns of
 *     one role are merged, the shape the API expects.
 *   - An id the API would refuse (`^[a-zA-Z0-9_-]+$`, from another provider's
 *     tape) is rewritten for this request only, the same way on the call and
 *     its result.
 *   - No `temperature`, `top_p` or `top_k`, and no `budget_tokens`: reasoning
 *     is `thinking` plus `output_config.effort` (`capabilities.ts`).
 *   - No assistant prefill: the last turn is always the user's.
 *   - Content is text only: the engine's message contract carries no images.
 */

import type Anthropic from "@anthropic-ai/sdk";

import { requestedReasoningEffort } from "../reasoning-effort.js";
import { normalizeToolSchemaForProvider } from "../schema-normalizer.js";
import { buildTranscript, type TranscriptTurn } from "../native/transcript.js";
import type { InferenceConfig, ProviderMessage, ToolDefinition } from "../types.js";
import { reasoningParams, type AnthropicReasoning } from "./capabilities.js";

type MessageParam = Anthropic.Messages.MessageParam;
type ContentBlockParam = Anthropic.Messages.ContentBlockParam;
type TextBlockParam = Anthropic.Messages.TextBlockParam;
export type AnthropicStreamingBody = Anthropic.Messages.MessageCreateParamsStreaming;

const EPHEMERAL = { type: "ephemeral" as const };

/** A JSON-schema output the caller asked for (`chatCompletionSimple`). */
export interface AnthropicJsonSchemaFormat {
  readonly schema: Record<string, unknown>;
}

export interface AnthropicBodyArgs {
  readonly messages: readonly ProviderMessage[];
  readonly tools: readonly ToolDefinition[];
  readonly config: InferenceConfig;
  readonly reasoning: AnthropicReasoning;
  readonly jsonSchema?: AnthropicJsonSchemaFormat;
}

/** Text the API accepts: it refuses an empty or whitespace-only text block. */
function hasText(text: string): boolean {
  return text.trim().length > 0;
}

const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;

/** Rewrites ids the API would refuse, the same way every time within one request. */
function idMapper(): (id: string) => string {
  const assigned = new Map<string, string>();
  const used = new Set<string>();
  return (id: string) => {
    const known = assigned.get(id);
    if (known !== undefined) return known;
    let next = SAFE_ID.test(id) && !used.has(id) ? id : `toolu_vex_${id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "call"}`;
    let suffix = 1;
    while (used.has(next)) next = `${next.slice(0, 120)}_${suffix++}`;
    assigned.set(id, next);
    used.add(next);
    return next;
  };
}

interface Turn {
  role: "user" | "assistant";
  content: ContentBlockParam[];
}

function withCache<T extends ContentBlockParam>(block: T, cached: boolean): T {
  return cached ? { ...block, cache_control: EPHEMERAL } : block;
}

function blocksOf(turn: TranscriptTurn, mapId: (id: string) => string): { role: Turn["role"]; blocks: ContentBlockParam[] } {
  if (turn.kind === "user") {
    const cached = turn.cacheHint === "history_tail";
    return {
      role: "user",
      blocks: hasText(turn.text) ? [withCache({ type: "text", text: turn.text }, cached)] : [],
    };
  }
  if (turn.kind === "tool_results") {
    return {
      role: "user",
      blocks: turn.results.map((result) =>
        withCache(
          {
            type: "tool_result" as const,
            tool_use_id: mapId(result.callId),
            ...(hasText(result.content) && { content: result.content }),
          },
          result.cacheHint === "history_tail",
        ),
      ),
    };
  }
  const blocks: ContentBlockParam[] = [];
  if (hasText(turn.text)) blocks.push({ type: "text", text: turn.text });
  for (const call of turn.toolCalls) {
    blocks.push({ type: "tool_use", id: mapId(call.id), name: call.command, input: call.args });
  }
  if (turn.cacheHint === "history_tail" && blocks.length > 0) {
    const last = blocks.length - 1;
    const tail = blocks[last];
    if (tail !== undefined) blocks[last] = withCache(tail, true);
  }
  return { role: "assistant", blocks };
}

/** The `messages` array: merged turns, user first and last. */
export function anthropicMessages(messages: readonly ProviderMessage[]): {
  readonly system: TextBlockParam[];
  readonly messages: MessageParam[];
} {
  const transcript = buildTranscript(messages, "anthropic");
  const system: TextBlockParam[] = transcript.system
    .filter((part) => hasText(part.text))
    .map((part) => withCache({ type: "text" as const, text: part.text }, part.cacheHint === "static_prefix"));

  const mapId = idMapper();
  const turns: Turn[] = [];
  for (const turn of transcript.turns) {
    const { role, blocks } = blocksOf(turn, mapId);
    if (blocks.length === 0) continue;
    const previous = turns[turns.length - 1];
    if (previous !== undefined && previous.role === role) {
      previous.content.push(...blocks);
    } else {
      turns.push({ role, content: blocks });
    }
  }
  // Tool results open their user turn; any text in the same turn follows.
  for (const turn of turns) {
    if (turn.role !== "user") continue;
    const results = turn.content.filter((block) => block.type === "tool_result");
    if (results.length === 0) continue;
    turn.content = [...results, ...turn.content.filter((block) => block.type !== "tool_result")];
  }
  if (turns[0]?.role !== "user") {
    turns.unshift({ role: "user", content: [{ type: "text", text: "(conversation continues)" }] });
  }
  if (turns[turns.length - 1]?.role !== "user") {
    turns.push({ role: "user", content: [{ type: "text", text: "Continue." }] });
  }
  return { system, messages: turns.map((turn) => ({ role: turn.role, content: turn.content })) };
}

function anthropicTools(tools: readonly ToolDefinition[]): Anthropic.Messages.Tool[] {
  return tools.map((tool) => {
    const schema = normalizeToolSchemaForProvider(tool.function.parameters);
    return {
      name: tool.function.name,
      description: tool.function.description,
      input_schema: { ...schema, type: "object" as const },
    };
  });
}

/** The output cap: the turn's own, never above the model's. */
export function maxTokensOf(config: InferenceConfig): number {
  const modelMax = config.modelMaxCompletionTokens;
  return modelMax !== undefined && modelMax > 0 ? Math.min(config.maxOutputTokens, modelMax) : config.maxOutputTokens;
}

export function buildAnthropicBody(args: AnthropicBodyArgs): AnthropicStreamingBody {
  const { config, reasoning } = args;
  const { system, messages } = anthropicMessages(args.messages);
  const thinking = reasoningParams(config.model, requestedReasoningEffort(config), reasoning);
  const format =
    args.jsonSchema !== undefined && reasoning.structuredOutputs
      ? { type: "json_schema" as const, schema: args.jsonSchema.schema }
      : undefined;
  const outputConfig =
    thinking.effort !== undefined || format !== undefined
      ? {
          ...(thinking.effort !== undefined && { effort: thinking.effort }),
          ...(format !== undefined && { format }),
        }
      : undefined;
  return {
    model: config.model,
    max_tokens: maxTokensOf(config),
    messages,
    ...(system.length > 0 && { system }),
    ...(args.tools.length > 0 && { tools: anthropicTools(args.tools) }),
    ...(thinking.thinking !== undefined && { thinking: { ...thinking.thinking } }),
    ...(outputConfig !== undefined && { output_config: outputConfig }),
    stream: true,
  };
}
