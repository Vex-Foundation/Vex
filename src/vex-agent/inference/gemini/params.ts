/**
 * The Gemini `generateContent` request for one engine request. Pure: the same
 * arguments always give the same request.
 *
 *   - The leading system messages are the `systemInstruction`; a later system
 *     message (a mid-tape cue, the trailing turn state) is a user part in
 *     place, so the stable prefix stays byte-identical and Gemini's implicit
 *     prompt cache can reuse it.
 *   - Tool calls and results pair up in adjacent turns (`native/transcript.ts`)
 *     and carry the same id on both sides. A call's thought signature comes
 *     back from the replay payload; on a Gemini 3 model a model turn whose
 *     first call has none gets Google's documented stand-in.
 *   - Tool schemas go as JSON Schema (`parametersJsonSchema`).
 *   - No temperature or other sampling field; reasoning is the
 *     `thinkingConfig` (`capabilities.ts`).
 *   - The SDK's automatic continuation (which resends a request after a
 *     dropped stream) and automatic function calling are switched off.
 *   - The first and the last turn are the user's.
 *   - Content is text only: the engine's message contract carries no images.
 */

import type { Content, GenerateContentParameters, Part } from "@google/genai";

import { requestedReasoningEffort } from "../reasoning-effort.js";
import { normalizeToolSchemaForProvider } from "../schema-normalizer.js";
import { buildTranscript, type TranscriptTurn } from "../native/transcript.js";
import type { InferenceConfig, ProviderMessage, ToolDefinition } from "../types.js";
import { thinkingConfigOf, type GeminiReasoning } from "./capabilities.js";
import { geminiReplayOf, SKIP_THOUGHT_SIGNATURE } from "./replay.js";

export interface GeminiRequestArgs {
  readonly messages: readonly ProviderMessage[];
  readonly tools: readonly ToolDefinition[];
  readonly config: InferenceConfig;
  readonly reasoning: GeminiReasoning;
  /** A JSON-schema output the caller asked for (`chatCompletionSimple`). */
  readonly jsonSchema?: Record<string, unknown>;
  readonly abortSignal?: AbortSignal;
}

function hasText(text: string): boolean {
  return text.trim().length > 0;
}

function partsOf(turn: TranscriptTurn, reasoning: GeminiReasoning): { role: "user" | "model"; parts: Part[] } {
  if (turn.kind === "user") {
    return { role: "user", parts: hasText(turn.text) ? [{ text: turn.text }] : [] };
  }
  if (turn.kind === "tool_results") {
    return {
      role: "user",
      parts: turn.results.map((result) => ({
        functionResponse: { id: result.callId, name: result.name, response: { output: result.content } },
      })),
    };
  }
  const replay = geminiReplayOf(turn.reasoningReplay);
  const parts: Part[] = [];
  if (hasText(turn.text)) parts.push({ text: turn.text });
  turn.toolCalls.forEach((call, index) => {
    const signature =
      replay?.signatureFor(call.id) ??
      (index === 0 && reasoning.needsThoughtSignatures ? SKIP_THOUGHT_SIGNATURE : undefined);
    parts.push({
      functionCall: { id: call.id, name: call.command, args: call.args },
      ...(signature !== undefined && { thoughtSignature: signature }),
    });
  });
  return { role: "model", parts };
}

export function geminiContents(
  messages: readonly ProviderMessage[],
  reasoning: GeminiReasoning,
): { readonly systemInstruction: Content | undefined; readonly contents: Content[] } {
  const transcript = buildTranscript(messages, "gemini");
  const systemParts = transcript.system.filter((part) => hasText(part.text)).map((part) => ({ text: part.text }));
  const contents: { role: "user" | "model"; parts: Part[] }[] = [];
  for (const turn of transcript.turns) {
    const { role, parts } = partsOf(turn, reasoning);
    if (parts.length === 0) continue;
    const previous = contents[contents.length - 1];
    if (previous !== undefined && previous.role === role) previous.parts.push(...parts);
    else contents.push({ role, parts });
  }
  // Function responses open their user turn; any text in the same turn follows.
  for (const content of contents) {
    if (content.role !== "user") continue;
    const responses = content.parts.filter((part) => part.functionResponse !== undefined);
    if (responses.length === 0) continue;
    content.parts = [...responses, ...content.parts.filter((part) => part.functionResponse === undefined)];
  }
  if (contents[0]?.role !== "user") contents.unshift({ role: "user", parts: [{ text: "(conversation continues)" }] });
  if (contents[contents.length - 1]?.role !== "user") contents.push({ role: "user", parts: [{ text: "Continue." }] });
  return {
    systemInstruction: systemParts.length > 0 ? { parts: systemParts } : undefined,
    contents,
  };
}

/** The output cap: the turn's own, never above the model's. */
function maxOutputOf(config: InferenceConfig): number {
  const modelMax = config.modelMaxCompletionTokens;
  return modelMax !== undefined && modelMax > 0 ? Math.min(config.maxOutputTokens, modelMax) : config.maxOutputTokens;
}

export function buildGeminiRequest(args: GeminiRequestArgs): GenerateContentParameters {
  const { config, reasoning } = args;
  const { systemInstruction, contents } = geminiContents(args.messages, reasoning);
  const thinkingConfig = thinkingConfigOf(requestedReasoningEffort(config), reasoning);
  return {
    model: config.model,
    contents,
    config: {
      ...(systemInstruction !== undefined && { systemInstruction }),
      maxOutputTokens: maxOutputOf(config),
      ...(thinkingConfig !== undefined && { thinkingConfig }),
      ...(args.tools.length > 0 && {
        tools: [
          {
            functionDeclarations: args.tools.map((tool) => ({
              name: tool.function.name,
              description: tool.function.description,
              parametersJsonSchema: normalizeToolSchemaForProvider(tool.function.parameters),
            })),
          },
        ],
      }),
      ...(args.jsonSchema !== undefined && {
        responseMimeType: "application/json",
        responseJsonSchema: args.jsonSchema,
      }),
      automaticFunctionCalling: { disable: true },
      automaticContinuation: false,
      ...(args.abortSignal !== undefined && { abortSignal: args.abortSignal }),
    },
  };
}
