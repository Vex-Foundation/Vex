/**
 * Which inference backend the engine is configured for right now, read the
 * way the engine's registry reads it (`resolveInferenceMode`), so the copy
 * main and the renderer show for a failure always names the backend that
 * actually failed. Read per call: a provider change applies at once.
 *
 * For a direct provider (Anthropic, Google Gemini) it answers which, and its
 * key while the vault is unlocked.
 *
 * For the user's own (OpenAI-compatible) provider it also answers which
 * preset is in effect ("Groq", "Ollama"), so an error names the account to
 * check, and where its requests go, read the same way the engine reads it
 * (`AGENT_PROVIDER_PRESET`, the preset's own address or the checked Custom
 * `AGENT_BASE_URL`, and the preset's own key, mirrored from the vault only
 * while it is unlocked).
 */

import type { InferenceProviderMode } from "@shared/engine-error-classification.js";
import { resolveInferenceMode } from "@vex-agent/inference/config.js";
import { checkBaseUrl } from "@vex-agent/inference/openai-compatible/base-url.js";
import {
  getOpenAICompatiblePreset,
  isOpenAICompatiblePresetId,
  type OpenAICompatiblePreset,
} from "@vex-agent/inference/openai-compatible/presets.js";
import { NATIVE_PROVIDER_KEY_ENV, OPENAI_COMPATIBLE_KEY_ENV } from "@vex-lib/secret-keys.js";

export function activeInferenceProviderMode(): InferenceProviderMode {
  const mode = resolveInferenceMode();
  return mode === "vexcloud" || mode === "openai-compatible" || mode === "anthropic" || mode === "gemini"
    ? mode
    : "openrouter";
}

/** The direct provider in effect (Anthropic, Google Gemini), or `null` for another backend. */
export function activeNativeProvider(): "anthropic" | "gemini" | null {
  const mode = activeInferenceProviderMode();
  return mode === "anthropic" || mode === "gemini" ? mode : null;
}

/** The active direct provider's key, mirrored from the vault only while it is unlocked. A SECRET. */
export function activeNativeApiKey(): string | null {
  const native = activeNativeProvider();
  if (native === null) return null;
  const key = process.env[NATIVE_PROVIDER_KEY_ENV[native]]?.trim();
  return key !== undefined && key.length > 0 ? key : null;
}

/** The OpenAI-compatible preset in effect, or `null` when none (or another backend). */
export function activeOpenAICompatiblePreset(): OpenAICompatiblePreset | null {
  if (resolveInferenceMode() !== "openai-compatible") return null;
  const raw = process.env.AGENT_PROVIDER_PRESET?.trim().toLowerCase();
  return isOpenAICompatiblePresetId(raw) ? getOpenAICompatiblePreset(raw) : null;
}

/** Where the active OpenAI-compatible provider's requests go, with what key. */
export interface ActiveOpenAICompatibleEndpoint {
  readonly preset: OpenAICompatiblePreset;
  readonly baseUrl: string;
  /** A SECRET, or `null` for a keyless endpoint. Never logged or sent to the renderer. */
  readonly apiKey: string | null;
}

export function activeOpenAICompatibleEndpoint(): ActiveOpenAICompatibleEndpoint | null {
  const preset = activeOpenAICompatiblePreset();
  if (preset === null) return null;
  let baseUrl = preset.baseUrl;
  if (baseUrl === null) {
    const checked = checkBaseUrl(process.env.AGENT_BASE_URL ?? "");
    if (!checked.ok) return null;
    baseUrl = checked.url;
  }
  const key = process.env[OPENAI_COMPATIBLE_KEY_ENV[preset.id]]?.trim();
  return { preset, baseUrl, apiKey: key !== undefined && key.length > 0 ? key : null };
}

/** The name users read for the backend in effect: "OpenRouter", "Vex Inference", "Groq". */
export function activeProviderDisplayName(): string {
  switch (activeInferenceProviderMode()) {
    case "vexcloud":
      return "Vex Inference";
    case "openai-compatible":
      return activeOpenAICompatiblePreset()?.displayName ?? "your model provider";
    case "openrouter":
      return "OpenRouter";
    case "anthropic":
      return "Anthropic";
    case "gemini":
      return "Google Gemini";
  }
}
