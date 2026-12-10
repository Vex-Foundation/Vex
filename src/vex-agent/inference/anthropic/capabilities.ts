/**
 * What a Claude model accepts for reasoning, read from the Models API
 * (`GET /v1/models/{id}`: `capabilities.effort` and `capabilities.thinking`),
 * and how a requested effort becomes the request's `thinking` and
 * `output_config.effort`.
 *
 * The rules (Anthropic's current request surface):
 *   - depth is `output_config.effort` (low, medium, high, xhigh, max) with
 *     adaptive thinking; `budget_tokens` and the sampling parameters are never
 *     sent (the API version the SDK sends refuses them);
 *   - "Off" exists only where the model accepts `thinking: {type:"disabled"}`
 *     or, failing that, `{type:"between_tools"}`; a model with neither (Claude
 *     Opus 5.5, the Fable line) always thinks, so its selector has no Off;
 *   - whenever thinking runs, it is asked for with `display: "summarized"`, so
 *     the reasoning streams as text: the default `"omitted"` streams empty
 *     thinking blocks, a silent pause the stream bounds would read as a stall;
 *   - with no effort chosen, nothing is sent on a model that does not think by
 *     default; on one that does (the 5 generation and later) only the display
 *     is set, so the vendor's own default effort applies.
 */

import type Anthropic from "@anthropic-ai/sdk";

import { clampReasoningEffort } from "../reasoning-effort.js";
import type { ReasoningEffort, ReasoningEffortSupport } from "../types.js";

type ModelInfo = Anthropic.Models.ModelInfo;

/** How a model switches thinking off, when it can. */
export type AnthropicOffMode = "disabled" | "between_tools" | null;

export interface AnthropicReasoning {
  /** The selectable efforts, `none` first when the model can switch thinking off. */
  readonly efforts: readonly ReasoningEffort[];
  readonly offMode: AnthropicOffMode;
  /** Whether `thinking: {type:"adaptive"}` is accepted. */
  readonly adaptive: boolean;
  /** Whether `output_config.format` (JSON schema output) is accepted. */
  readonly structuredOutputs: boolean;
}

const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

export const NO_ANTHROPIC_REASONING: AnthropicReasoning = {
  efforts: [],
  offMode: null,
  adaptive: false,
  structuredOutputs: false,
};

/** The reasoning surface a Models API row describes. Unknown capabilities mean none. */
export function anthropicReasoningOf(info: Pick<ModelInfo, "capabilities"> | null): AnthropicReasoning {
  const capabilities = info?.capabilities ?? null;
  if (capabilities === null) return NO_ANTHROPIC_REASONING;
  const effort = capabilities.effort;
  const thinking = capabilities.thinking;
  const positive: ReasoningEffort[] = [];
  if (effort.supported) {
    for (const level of EFFORT_LEVELS) {
      if (effort[level]?.supported === true) positive.push(level);
    }
  }
  const types = thinking.supported ? thinking.types : null;
  const offMode: AnthropicOffMode =
    types?.disabled.supported === true ? "disabled" : types?.between_tools.supported === true ? "between_tools" : null;
  return {
    efforts: positive.length === 0 ? [] : offMode !== null ? ["none", ...positive] : positive,
    offMode: positive.length === 0 ? null : offMode,
    adaptive: types?.adaptive.supported === true,
    structuredOutputs: capabilities.structured_outputs.supported,
  };
}

/** The engine's effort-support view, or `null` when the model takes no effort. */
export function anthropicEffortSupport(reasoning: AnthropicReasoning): ReasoningEffortSupport | null {
  return reasoning.efforts.length === 0 ? null : { efforts: reasoning.efforts };
}

/**
 * Whether the model thinks when the request says nothing about thinking: the
 * Claude 5 generation and later do, the 4 generation does not.
 */
export function thinksByDefault(model: string): boolean {
  const match = /^claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)/.exec(model);
  return match !== null && Number(match[1]) >= 5;
}

export type ThinkingParam =
  | { readonly type: "adaptive"; readonly display: "summarized" }
  | { readonly type: "disabled" }
  | { readonly type: "between_tools" };

export interface ReasoningParams {
  readonly thinking?: ThinkingParam;
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

function isEffortLevel(value: ReasoningEffort): value is (typeof EFFORT_LEVELS)[number] {
  return (EFFORT_LEVELS as readonly string[]).includes(value);
}

/**
 * The `thinking` and `output_config.effort` for a request, from the effort the
 * engine asked for (`null`: none chosen) and the model's surface.
 */
export function reasoningParams(
  model: string,
  requested: ReasoningEffort | null,
  reasoning: AnthropicReasoning,
): ReasoningParams {
  const summarized: ThinkingParam = { type: "adaptive", display: "summarized" };
  if (requested === null || reasoning.efforts.length === 0) {
    return reasoning.adaptive && thinksByDefault(model) ? { thinking: summarized } : {};
  }
  const effort = clampReasoningEffort(requested, { efforts: reasoning.efforts });
  if (effort === "none") {
    return reasoning.offMode === null ? {} : { thinking: { type: reasoning.offMode } };
  }
  if (!isEffortLevel(effort)) return reasoning.adaptive && thinksByDefault(model) ? { thinking: summarized } : {};
  return reasoning.adaptive ? { thinking: summarized, effort } : { effort };
}
