/**
 * Anthropic stream events as the provider-neutral stream chunks.
 *
 *   - text deltas are content, thinking deltas are reasoning (signatures are
 *     not kept: see `provider.ts` on reasoning replay);
 *   - each `tool_use` block is one tool call, numbered in the order its block
 *     started, with its JSON input streamed as argument deltas;
 *   - usage is read from `message_start` and `message_delta` (the delta's
 *     values are cumulative and win) and reported once, at the end;
 *     `promptTokens` counts cache reads and cache writes too, the meaning the
 *     engine prices with (`openrouter/cost.ts`);
 *   - the stop reason becomes the finish reason the engine reads: `end_turn`
 *     and `stop_sequence` are `stop`, `max_tokens` and
 *     `model_context_window_exceeded` are `length`, `tool_use` is
 *     `tool_calls`, `refusal` is `content_filter`, `pause_turn` passes as is.
 *
 * A REFUSAL IS A CLEAN ANSWER. The safety classifiers can stop a response
 * (HTTP 200, `stop_reason: "refusal"`). The turn ends with a short visible
 * note instead of an empty answer, and any tool call the response had begun
 * is made unparseable, so the engine refuses that batch whole: a declined
 * response never dispatches a tool.
 */

import type Anthropic from "@anthropic-ai/sdk";

import { boundedGenerationId } from "../openrouter/provider-signals.js";
import type { InferenceUsage, StreamChunk } from "../types.js";

type StreamEvent = Anthropic.Messages.RawMessageStreamEvent;

/** The note an answer carries when the safety classifiers declined it. */
export const ANTHROPIC_REFUSAL_NOTE = "Claude declined to continue this request.";

/** Appended to a begun tool call on refusal: no JSON object ends this way. */
const REFUSED_CALL_SUFFIX = "\n[declined]";

const STOP_REASON_FINISH: Readonly<Record<string, string>> = {
  end_turn: "stop",
  stop_sequence: "stop",
  max_tokens: "length",
  model_context_window_exceeded: "length",
  tool_use: "tool_calls",
  refusal: "content_filter",
};

function finishOf(stopReason: string): string {
  return STOP_REASON_FINISH[stopReason] ?? stopReason.slice(0, 64);
}

function count(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Usage numbers kept between `message_start` and `message_delta`. */
interface UsageState {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  thinking: number | null;
}

export function usageFromState(state: UsageState): InferenceUsage {
  const prompt = state.input + state.cacheRead + state.cacheWrite;
  return {
    promptTokens: prompt,
    completionTokens: state.output,
    totalTokens: prompt + state.output,
    ...(state.cacheRead > 0 && { cachedTokens: state.cacheRead }),
    ...(state.cacheWrite > 0 && { cacheWriteTokens: state.cacheWrite }),
    ...(state.thinking !== null && { reasoningTokens: state.thinking }),
  };
}

/** The outcome the adapter reads after the stream ends. */
export interface AnthropicStreamOutcome {
  /** Whether `message_stop` arrived: a stream that ends without it was cut. */
  completed: boolean;
  /** The model the API says answered (`message_start`). */
  model: string | null;
}

/**
 * Map the SDK's event stream to stream chunks. Stateful per call: create one
 * per request.
 */
export function createAnthropicStreamMapper(): {
  readonly map: (event: StreamEvent) => StreamChunk[];
  readonly outcome: AnthropicStreamOutcome;
} {
  const usage: UsageState = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, thinking: null };
  const outcome: AnthropicStreamOutcome = { completed: false, model: null };
  /** Block index -> tool-call ordinal. */
  const toolIndexByBlock = new Map<number, number>();
  let generationId: string | null = null;
  let stopReason: string | null = null;
  let textSeen = false;

  const map = (event: StreamEvent): StreamChunk[] => {
    switch (event.type) {
      case "message_start": {
        const message = event.message;
        generationId = boundedGenerationId(message.id);
        outcome.model = typeof message.model === "string" ? message.model.slice(0, 128) : null;
        const start: Partial<typeof message.usage> = message.usage ?? {};
        usage.input = count(start.input_tokens);
        usage.cacheRead = count(start.cache_read_input_tokens);
        usage.cacheWrite = count(start.cache_creation_input_tokens);
        usage.output = count(start.output_tokens);
        return [];
      }
      case "content_block_start": {
        const block = event.content_block;
        if (block.type === "tool_use") {
          const ordinal = toolIndexByBlock.size;
          toolIndexByBlock.set(event.index, ordinal);
          return [{ type: "tool_call_delta", toolCallIndex: ordinal, toolCallId: block.id, toolCallName: block.name }];
        }
        if (block.type === "text" && block.text.length > 0) {
          textSeen = true;
          return [{ type: "content", text: block.text }];
        }
        if (block.type === "thinking" && block.thinking.length > 0) {
          return [{ type: "reasoning", reasoningText: block.thinking }];
        }
        return [];
      }
      case "content_block_delta": {
        const delta = event.delta;
        if (delta.type === "text_delta" && delta.text.length > 0) {
          textSeen = true;
          return [{ type: "content", text: delta.text }];
        }
        if (delta.type === "thinking_delta" && delta.thinking.length > 0) {
          return [{ type: "reasoning", reasoningText: delta.thinking }];
        }
        if (delta.type === "input_json_delta" && delta.partial_json.length > 0) {
          const ordinal = toolIndexByBlock.get(event.index);
          if (ordinal === undefined) return [];
          return [{ type: "tool_call_delta", toolCallIndex: ordinal, toolCallArgsDelta: delta.partial_json }];
        }
        return [];
      }
      case "content_block_stop":
        return [];
      case "message_delta": {
        // Every field is read as possibly absent: a field the delta leaves
        // out keeps the figure `message_start` gave, never resets it to 0.
        const reason: unknown = event.delta.stop_reason;
        if (typeof reason === "string") stopReason = reason;
        const delta: Partial<typeof event.usage> = event.usage ?? {};
        if (typeof delta.input_tokens === "number") usage.input = count(delta.input_tokens);
        if (typeof delta.cache_read_input_tokens === "number") usage.cacheRead = count(delta.cache_read_input_tokens);
        if (typeof delta.cache_creation_input_tokens === "number") usage.cacheWrite = count(delta.cache_creation_input_tokens);
        if (typeof delta.output_tokens === "number") usage.output = count(delta.output_tokens);
        const thinking: unknown = delta.output_tokens_details?.thinking_tokens;
        if (typeof thinking === "number") usage.thinking = count(thinking);
        return [];
      }
      case "message_stop": {
        outcome.completed = true;
        const chunks: StreamChunk[] = [];
        if (stopReason === "refusal") {
          for (const ordinal of toolIndexByBlock.values()) {
            chunks.push({ type: "tool_call_delta", toolCallIndex: ordinal, toolCallArgsDelta: REFUSED_CALL_SUFFIX });
          }
          chunks.push({ type: "content", text: textSeen ? `\n\n${ANTHROPIC_REFUSAL_NOTE}` : ANTHROPIC_REFUSAL_NOTE });
        }
        chunks.push({ type: "usage", usage: usageFromState(usage) });
        chunks.push({
          type: "done",
          ...(stopReason !== null && { finishReason: finishOf(stopReason) }),
          ...(generationId !== null && { generationId }),
          servingProvider: "anthropic",
        });
        return chunks;
      }
      default:
        return [];
    }
  };
  return { map, outcome };
}
