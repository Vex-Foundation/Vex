/**
 * Gemini stream responses as the provider-neutral stream chunks.
 *
 *   - text parts are content, thought parts (`thought: true`) are reasoning;
 *   - each function-call part is one tool call, numbered in arrival order,
 *     its arguments sent whole as one argument delta; a call with no id gets
 *     a fresh one, so the engine can pair its result;
 *   - a call's thought signature is kept for the replay payload
 *     (`replay.ts`), never put on a chunk the engine forwards;
 *   - usage: each chunk's `usageMetadata` is a running total, so the last one
 *     wins. `promptTokens` includes cached tokens (Gemini's meaning, and the
 *     one the engine prices with); the completion counts thought tokens, which
 *     Google bills as output;
 *   - the finish reason the engine reads: `STOP` is `stop` (`tool_calls` when
 *     the response called a tool), `MAX_TOKENS` is `length`, a safety stop is
 *     `content_filter`, anything else passes lower-cased.
 *
 * A SAFETY STOP IS A CLEAN ANSWER, the same rule as the Anthropic adapter: a
 * blocked prompt or a response stopped for safety, recitation, a blocklist or
 * personal data ends with a short visible note, and any tool call the
 * response had begun is made unparseable so the engine refuses the batch.
 */

import { randomUUID } from "node:crypto";

import type { GenerateContentResponse, GenerateContentResponseUsageMetadata } from "@google/genai";

import { boundedGenerationId } from "../openrouter/provider-signals.js";
import type { InferenceUsage, StreamChunk } from "../types.js";
import { sealGeminiReplay } from "./replay.js";

export const GEMINI_REFUSAL_NOTE = "Gemini declined to continue this request.";

const REFUSED_CALL_SUFFIX = "\n[declined]";

/** Finish reasons that mean a safety system stopped the response. */
const SAFETY_STOPS: ReadonlySet<string> = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "IMAGE_RECITATION",
]);

function count(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function usageFromMetadata(meta: GenerateContentResponseUsageMetadata): InferenceUsage {
  const prompt = count(meta.promptTokenCount);
  const thoughts = count(meta.thoughtsTokenCount);
  const completion = count(meta.candidatesTokenCount) + thoughts;
  const cached = count(meta.cachedContentTokenCount);
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: prompt + completion,
    ...(cached > 0 && { cachedTokens: cached }),
    ...(meta.thoughtsTokenCount !== undefined && { reasoningTokens: thoughts }),
  };
}

export interface GeminiStreamOutcome {
  /** Whether a finish reason (or a prompt block) arrived: a stream without one was cut. */
  completed: boolean;
}

export function createGeminiStreamMapper(makeId: () => string = () => `call_${randomUUID()}`): {
  readonly map: (response: GenerateContentResponse) => StreamChunk[];
  readonly finish: () => StreamChunk[];
  readonly outcome: GeminiStreamOutcome;
} {
  const outcome: GeminiStreamOutcome = { completed: false };
  const signatures = new Map<string, string>();
  let toolCalls = 0;
  let textSeen = false;
  let usage: InferenceUsage | null = null;
  let finishReason: string | null = null;
  let refused = false;
  let generationId: string | null = null;

  const map = (response: GenerateContentResponse): StreamChunk[] => {
    const chunks: StreamChunk[] = [];
    if (generationId === null) generationId = boundedGenerationId(response.responseId);
    if (response.usageMetadata !== undefined) usage = usageFromMetadata(response.usageMetadata);
    if (response.promptFeedback?.blockReason !== undefined) {
      refused = true;
      outcome.completed = true;
      finishReason = "content_filter";
    }
    const candidate = response.candidates?.[0];
    for (const part of candidate?.content?.parts ?? []) {
      if (part.functionCall !== undefined) {
        const id = part.functionCall.id !== undefined && part.functionCall.id.length > 0 ? part.functionCall.id : makeId();
        const name = part.functionCall.name ?? "";
        if (part.thoughtSignature !== undefined && part.thoughtSignature.length > 0) {
          signatures.set(id, part.thoughtSignature);
        }
        chunks.push({
          type: "tool_call_delta",
          toolCallIndex: toolCalls,
          toolCallId: id,
          ...(name.length > 0 && { toolCallName: name }),
          toolCallArgsDelta: JSON.stringify(part.functionCall.args ?? {}),
        });
        toolCalls += 1;
        continue;
      }
      if (typeof part.text === "string" && part.text.length > 0) {
        if (part.thought === true) {
          chunks.push({ type: "reasoning", reasoningText: part.text });
        } else {
          textSeen = true;
          chunks.push({ type: "content", text: part.text });
        }
      }
    }
    const reason = candidate?.finishReason;
    if (reason !== undefined && reason !== "FINISH_REASON_UNSPECIFIED") {
      outcome.completed = true;
      if (SAFETY_STOPS.has(reason)) {
        refused = true;
        finishReason = "content_filter";
      } else if (reason === "STOP") {
        finishReason = toolCalls > 0 ? "tool_calls" : "stop";
      } else if (reason === "MAX_TOKENS") {
        finishReason = "length";
      } else {
        finishReason = reason.toLowerCase().slice(0, 64);
      }
    }
    return chunks;
  };

  const finish = (): StreamChunk[] => {
    const chunks: StreamChunk[] = [];
    if (refused) {
      for (let index = 0; index < toolCalls; index++) {
        chunks.push({ type: "tool_call_delta", toolCallIndex: index, toolCallArgsDelta: REFUSED_CALL_SUFFIX });
      }
      chunks.push({ type: "content", text: textSeen ? `\n\n${GEMINI_REFUSAL_NOTE}` : GEMINI_REFUSAL_NOTE });
    }
    if (usage !== null) chunks.push({ type: "usage", usage });
    const replay = refused ? undefined : sealGeminiReplay(signatures);
    chunks.push({
      type: "done",
      ...(finishReason !== null && { finishReason }),
      ...(generationId !== null && { generationId }),
      servingProvider: "google",
      ...(replay !== undefined && { reasoningReplay: replay }),
    });
    return chunks;
  };

  return { map, finish, outcome };
}
