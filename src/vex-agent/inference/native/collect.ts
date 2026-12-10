/**
 * A direct adapter's own stream collected into one buffered response.
 *
 * Both direct adapters send every call as a stream, buffered calls included,
 * so a long completion never meets a non-streaming request timeout and every
 * path reads the vendor's answer the same way. This is the buffered side:
 * text and reasoning joined, tool calls assembled by index, the last usage
 * kept. A tool call with no id, no name or arguments that are not a JSON
 * object is dropped and counted in `malformedToolCallCount`, the rule every
 * provider applies, so the turn loop refuses the whole batch.
 */

import logger from "@utils/logger.js";
import type {
  InferenceResponse,
  InferenceUsage,
  ParsedToolCall,
  ReasoningReplayPayload,
  StreamChunk,
} from "../types.js";

const ZERO_USAGE: InferenceUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

interface PendingCall {
  id: string;
  name: string;
  args: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function collectResponse(
  chunks: AsyncIterable<StreamChunk>,
  providerLabel: string,
): Promise<InferenceResponse> {
  let content = "";
  let contentSeen = false;
  let reasoning = "";
  let reasoningSeen = false;
  let usage: InferenceUsage | null = null;
  let finishReason: string | null = null;
  let generationId: string | null = null;
  let servingProvider: string | null = null;
  let reasoningReplay: ReasoningReplayPayload | undefined;
  const calls = new Map<number, PendingCall>();

  for await (const chunk of chunks) {
    switch (chunk.type) {
      case "content":
        contentSeen = true;
        content += chunk.text ?? "";
        break;
      case "reasoning":
        reasoningSeen = true;
        reasoning += chunk.reasoningText ?? "";
        break;
      case "tool_call_delta": {
        const index = chunk.toolCallIndex ?? 0;
        const pending = calls.get(index) ?? { id: "", name: "", args: "" };
        if (chunk.toolCallId !== undefined && pending.id.length === 0) pending.id = chunk.toolCallId;
        if (chunk.toolCallName !== undefined && pending.name.length === 0) pending.name = chunk.toolCallName;
        if (chunk.toolCallArgsDelta !== undefined) pending.args += chunk.toolCallArgsDelta;
        calls.set(index, pending);
        break;
      }
      case "usage":
        if (chunk.usage !== undefined) usage = chunk.usage;
        break;
      case "done":
        if (chunk.finishReason !== undefined) finishReason = chunk.finishReason;
        if (chunk.generationId !== undefined) generationId = chunk.generationId;
        if (chunk.servingProvider !== undefined) servingProvider = chunk.servingProvider;
        if (chunk.reasoningReplay !== undefined) reasoningReplay = chunk.reasoningReplay;
        break;
      case "error":
        // The direct adapters throw their failures; an error chunk is never
        // produced, and is ignored rather than guessed at.
        break;
    }
  }

  const parsed: ParsedToolCall[] = [];
  let malformedToolCallCount = 0;
  for (const index of [...calls.keys()].sort((a, b) => a - b)) {
    const call = calls.get(index);
    if (call === undefined) continue;
    let args: unknown;
    try {
      args = call.args.trim().length === 0 ? {} : JSON.parse(call.args);
    } catch {
      args = undefined;
    }
    if (call.id.length === 0 || call.name.length === 0 || !isRecord(args)) {
      malformedToolCallCount += 1;
      // Never log the arguments: they can carry addresses or amounts.
      logger.warn("inference.native.malformed_tool_call", {
        provider: providerLabel,
        name: call.name.slice(0, 64),
        argsLength: call.args.length,
        reason: call.id.length === 0 ? "missing_id" : call.name.length === 0 ? "missing_name" : "invalid_json",
      });
      continue;
    }
    parsed.push({ id: call.id, name: call.name, arguments: args });
  }

  return {
    content: parsed.length > 0 ? (contentSeen ? content : null) : content,
    toolCalls: parsed.length > 0 ? parsed : null,
    usage: usage ?? ZERO_USAGE,
    reasoning: reasoningSeen ? reasoning : null,
    finishReason,
    generationId,
    servingProvider,
    malformedToolCallCount,
    ...(parsed.length > 0 && reasoningReplay !== undefined && { reasoningReplay }),
  };
}
