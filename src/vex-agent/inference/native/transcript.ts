/**
 * The engine's message list reshaped for a vendor API that keeps the system
 * prompt apart and pairs every tool call with its result in the very next
 * turn (the Anthropic Messages API, Gemini `generateContent`).
 *
 * Provider-neutral and pure. What it guarantees:
 *   - tool-call ids are repaired first (`tool-call-id-normalization.ts`): the
 *     first occurrence kept, later duplicates and blanks rewritten;
 *   - the leading system messages (static prefix, summary) are the system
 *     prompt; a system message AFTER the conversation started (a mid-tape
 *     operator cue, the trailing turn state) stays where it is, as a user
 *     turn, so the order the engine chose is kept and the stable prefix is
 *     never rewritten by per-turn state;
 *   - every assistant tool call is followed by exactly one result: a missing
 *     one gets the same placeholder the OpenRouter mapper inserts, and a
 *     result that answers no call just before it becomes plain user text
 *     instead of a dangling result the vendor would refuse.
 */

import logger from "@utils/logger.js";
import { normalizeToolCallIds } from "../tool-call-id-normalization.js";
import { TOOL_RESULT_PLACEHOLDER_CONTENT } from "../openrouter/mappers.js";
import type {
  ProviderMessage,
  ProviderMessageCacheHint,
  ProviderToolCallRef,
  ReasoningReplayPayload,
} from "../types.js";

/** The text a synthesized result carries: the OpenRouter mapper's own. */
export { TOOL_RESULT_PLACEHOLDER_CONTENT };

export interface SystemPart {
  readonly text: string;
  readonly cacheHint: ProviderMessageCacheHint | undefined;
}

export interface ToolResultPart {
  readonly callId: string;
  /** The called tool's name, from the call it answers. */
  readonly name: string;
  readonly content: string;
  readonly cacheHint: ProviderMessageCacheHint | undefined;
}

export type TranscriptTurn =
  | {
      readonly kind: "user";
      readonly text: string;
      readonly cacheHint: ProviderMessageCacheHint | undefined;
      /** A system message after the conversation started. */
      readonly fromSystem: boolean;
    }
  | {
      readonly kind: "assistant";
      readonly text: string;
      readonly toolCalls: readonly ProviderToolCallRef[];
      readonly reasoningReplay: ReasoningReplayPayload | undefined;
      readonly cacheHint: ProviderMessageCacheHint | undefined;
    }
  | { readonly kind: "tool_results"; readonly results: readonly ToolResultPart[] };

export interface Transcript {
  readonly system: readonly SystemPart[];
  readonly turns: readonly TranscriptTurn[];
}

export function buildTranscript(messages: readonly ProviderMessage[], providerLabel: string): Transcript {
  const normalized = normalizeToolCallIds(messages).messages;
  const system: SystemPart[] = [];
  const turns: TranscriptTurn[] = [];
  let started = false;
  let synthesized = 0;
  let orphaned = 0;

  for (let i = 0; i < normalized.length; i++) {
    const message = normalized[i];
    if (message === undefined) continue;

    if (message.role === "system" && !started) {
      system.push({ text: message.content, cacheHint: message.cacheHint });
      continue;
    }
    started = true;

    if (message.role === "system" || message.role === "user") {
      turns.push({
        kind: "user",
        text: message.content,
        cacheHint: message.cacheHint,
        fromSystem: message.role === "system",
      });
      continue;
    }

    if (message.role === "tool") {
      // A result that answers no call just before it.
      orphaned += 1;
      turns.push({ kind: "user", text: message.content, cacheHint: message.cacheHint, fromSystem: false });
      continue;
    }

    const calls = message.toolCalls ?? [];
    turns.push({
      kind: "assistant",
      text: message.content,
      toolCalls: calls,
      reasoningReplay: message.reasoningReplay,
      cacheHint: message.cacheHint,
    });
    if (calls.length === 0) continue;

    const nameById = new Map(calls.map((call) => [call.id, call.command]));
    const answered = new Map<string, ToolResultPart>();
    const strays: ProviderMessage[] = [];
    let j = i + 1;
    for (; j < normalized.length; j++) {
      const next = normalized[j];
      if (next === undefined || next.role !== "tool") break;
      const id = next.toolCallId ?? "";
      const name = nameById.get(id);
      if (name === undefined || answered.has(id)) {
        orphaned += 1;
        strays.push(next);
        continue;
      }
      answered.set(id, { callId: id, name, content: next.content, cacheHint: next.cacheHint });
    }
    i = j - 1;
    const results = calls.map((call) => {
      const found = answered.get(call.id);
      if (found !== undefined) return found;
      synthesized += 1;
      return { callId: call.id, name: call.command, content: TOOL_RESULT_PLACEHOLDER_CONTENT, cacheHint: undefined };
    });
    turns.push({ kind: "tool_results", results });
    for (const stray of strays) {
      turns.push({ kind: "user", text: stray.content, cacheHint: stray.cacheHint, fromSystem: false });
    }
  }

  if (synthesized > 0 || orphaned > 0) {
    logger.warn("inference.native.transcript_repair", { provider: providerLabel, synthesized, orphaned });
  }
  return { system, turns };
}
