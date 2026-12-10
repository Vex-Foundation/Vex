/**
 * What a Gemini model accepts for reasoning, and how a requested effort
 * becomes its `thinkingConfig`.
 *
 * Read from the model id (the Models API says only whether a model thinks):
 *   - Gemini 3 and later take `thinkingLevel`. Flash and Flash-Lite accept
 *     minimal, low, medium and high; Pro accepts low and high. None can switch
 *     thinking off, so their selector has no Off.
 *   - Gemini 2.5 takes `thinkingBudget` in tokens: low 1,024, medium 8,192,
 *     high 24,576. Flash and Flash-Lite can switch it off (budget 0); Pro
 *     cannot.
 *   - Any other model is sent no thinking configuration at all.
 *
 * Whenever a model thinks, the request asks for its thought summaries
 * (`includeThoughts`), so reasoning streams as text instead of a silent pause
 * the stream bounds would read as a stall. Levels above high (xhigh, max)
 * are sent as high; a level below a model's lowest is sent as its lowest.
 */

import type { ThinkingConfig } from "@google/genai";
import { ThinkingLevel } from "@google/genai";

import { clampReasoningEffort, raiseReasoningEffort } from "../reasoning-effort.js";
import type { ReasoningEffort, ReasoningEffortSupport } from "../types.js";

export type GeminiThinkingKind = "level" | "budget" | null;

export interface GeminiReasoning {
  readonly kind: GeminiThinkingKind;
  /** The selectable efforts, `none` first when thinking can be switched off. */
  readonly efforts: readonly ReasoningEffort[];
  /** Gemini 3 and later: a function call must carry its thought signature back. */
  readonly needsThoughtSignatures: boolean;
}

export const NO_GEMINI_REASONING: GeminiReasoning = { kind: null, efforts: [], needsThoughtSignatures: false };

interface ParsedId {
  readonly major: number;
  readonly minor: number;
  readonly tier: "pro" | "flash" | "flash-lite";
}

function parseModelId(model: string): ParsedId | null {
  const match = /^gemini-(\d+)(?:\.(\d+))?-(pro|flash-lite|flash)(?:-|$)/.exec(model);
  if (match === null) return null;
  const tier = match[3];
  if (tier !== "pro" && tier !== "flash" && tier !== "flash-lite") return null;
  return { major: Number(match[1]), minor: match[2] === undefined ? 0 : Number(match[2]), tier };
}

/** The reasoning surface of `model`. `thinks: false` from the Models API means none. */
export function geminiReasoningOf(model: string, thinks: boolean | null = null): GeminiReasoning {
  const parsed = parseModelId(model);
  if (parsed === null || thinks === false) return NO_GEMINI_REASONING;
  if (parsed.major >= 3) {
    return {
      kind: "level",
      efforts: parsed.tier === "pro" ? ["low", "high"] : ["minimal", "low", "medium", "high"],
      needsThoughtSignatures: true,
    };
  }
  if (parsed.major === 2 && parsed.minor === 5) {
    return {
      kind: "budget",
      efforts: parsed.tier === "pro" ? ["low", "medium", "high"] : ["none", "low", "medium", "high"],
      needsThoughtSignatures: false,
    };
  }
  return NO_GEMINI_REASONING;
}

export function geminiEffortSupport(reasoning: GeminiReasoning): ReasoningEffortSupport | null {
  return reasoning.efforts.length === 0 ? null : { efforts: reasoning.efforts };
}

const LEVEL: Readonly<Partial<Record<ReasoningEffort, ThinkingLevel>>> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

const BUDGET: Readonly<Partial<Record<ReasoningEffort, number>>> = {
  none: 0,
  low: 1_024,
  medium: 8_192,
  high: 24_576,
};

/** The effort the model gets: clamped down, and xhigh or max sent as the model's highest. */
function fit(requested: ReasoningEffort, reasoning: GeminiReasoning): ReasoningEffort {
  const support = { efforts: reasoning.efforts };
  return requested === "xhigh" || requested === "max"
    ? raiseReasoningEffort(requested, support)
    : clampReasoningEffort(requested, support);
}

/** The `thinkingConfig` for a request, or `undefined` for none. */
export function thinkingConfigOf(
  requested: ReasoningEffort | null,
  reasoning: GeminiReasoning,
): ThinkingConfig | undefined {
  if (reasoning.kind === null) return undefined;
  if (requested === null) return { includeThoughts: true };
  const effort = fit(requested, reasoning);
  if (reasoning.kind === "level") {
    const level = LEVEL[effort];
    return level === undefined ? { includeThoughts: true } : { includeThoughts: true, thinkingLevel: level };
  }
  const budget = BUDGET[effort];
  if (budget === undefined) return { includeThoughts: true };
  return budget === 0 ? { thinkingBudget: 0 } : { includeThoughts: true, thinkingBudget: budget };
}
