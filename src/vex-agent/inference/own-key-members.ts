/**
 * Build the providers a chat turn may move to behind the default key
 * (`key-failover.ts`): the user's other verified keys in list order, then Vex
 * Inference when Fallback is on and a Vex Inference session is stored.
 *
 * Each member is the same provider class the registry builds for the default,
 * constructed from that key's own settings (`EnvConfig` with the key's
 * backend, model, address and key) instead of the environment's selection.
 * An Anthropic or Gemini key builds the direct adapter for that vendor.
 * No endpoint pin is carried to a member: a pin is an OpenRouter choice made
 * for the default model only.
 *
 * A member that cannot be built (a malformed address, a missing key) is
 * skipped and logged by position; it never stops the default from running.
 * A key that IS the default's own key is skipped too, so a refused call is
 * never sent to the same key again.
 */

import logger from "@utils/logger.js";
import type { EnvConfig } from "./config.js";
import type { FailoverMember } from "./key-failover.js";
import {
  backendOfOwnKey,
  backupKeys,
  nativeOfOwnKey,
  ownKeyProviderName,
  presetOfOwnKey,
  type OwnModelKey,
  type OwnModelKeys,
} from "./own-keys.js";
import { getOpenAICompatiblePreset } from "./openai-compatible/presets.js";
import type { InferenceProvider } from "./types.js";

/** Whether `key` is the very key the default selection runs on. */
function isDefaultsOwnKey(key: OwnModelKey, base: EnvConfig): boolean {
  const backend = backendOfOwnKey(key.provider);
  if (backend === "openrouter") {
    return (base.agentProvider ?? "openrouter") === "openrouter" && base.openrouterApiKey === key.apiKey;
  }
  if (backend !== "openai-compatible") {
    return base.agentProvider === backend && base.nativeApiKey === key.apiKey;
  }
  return (
    base.agentProvider === "openai-compatible" &&
    base.providerPreset === key.provider &&
    base.openAICompatibleApiKey === key.apiKey &&
    (key.baseUrl === null || base.baseUrl === key.baseUrl)
  );
}

/** The settings one key runs with, on top of the default's limits and bounds. */
export function envConfigForKey(base: EnvConfig, key: OwnModelKey): EnvConfig {
  const native = nativeOfOwnKey(key.provider);
  if (native !== null) {
    return {
      ...base,
      agentProvider: native,
      agentModel: key.model,
      openrouterEndpointTag: null,
      providerPreset: null,
      baseUrl: null,
      openAICompatibleApiKey: null,
      modelContextWindow: key.contextWindow,
      nativeApiKey: key.apiKey,
    };
  }
  const preset = presetOfOwnKey(key.provider);
  if (preset === null) {
    return {
      ...base,
      agentProvider: "openrouter",
      agentModel: key.model,
      openrouterApiKey: key.apiKey,
      openrouterEndpointTag: null,
      providerPreset: null,
      baseUrl: null,
      openAICompatibleApiKey: null,
      modelContextWindow: null,
      nativeApiKey: null,
    };
  }
  return {
    ...base,
    agentProvider: "openai-compatible",
    agentModel: key.model,
    openrouterEndpointTag: null,
    providerPreset: preset,
    baseUrl: getOpenAICompatiblePreset(preset).baseUrl ?? key.baseUrl,
    openAICompatibleApiKey: key.apiKey,
    modelContextWindow: key.contextWindow,
    nativeApiKey: null,
  };
}

export interface MemberFactories {
  readonly openrouter: (env: EnvConfig) => Promise<InferenceProvider>;
  readonly openaiCompatible: (env: EnvConfig) => Promise<InferenceProvider>;
  /** The direct adapter `env.agentProvider` names (Anthropic or Gemini). */
  readonly native: (env: EnvConfig) => Promise<InferenceProvider>;
}

const defaultFactories: MemberFactories = {
  openrouter: async (env) => {
    const { OpenRouterProvider } = await import("./openrouter.js");
    return new OpenRouterProvider(env);
  },
  openaiCompatible: async (env) => {
    const { OpenAICompatibleProvider } = await import("./openai-compatible/provider.js");
    return new OpenAICompatibleProvider(env);
  },
  native: async (env) => {
    if (env.agentProvider === "anthropic") {
      const { AnthropicProvider } = await import("./anthropic/provider.js");
      return new AnthropicProvider(env);
    }
    const { GeminiProvider } = await import("./gemini/provider.js");
    return new GeminiProvider(env);
  },
};

/**
 * The members behind the default, in the order a turn tries them. Empty when
 * the default is Vex Inference (own keys are not in use), or when there is
 * nothing to move to.
 */
export async function buildFailoverMembers(
  base: EnvConfig,
  list: OwnModelKeys,
  primaryId: string,
  factories: MemberFactories = defaultFactories,
): Promise<FailoverMember[]> {
  if (primaryId === "vexcloud") return [];
  const members: FailoverMember[] = [];
  for (const [index, key] of backupKeys(list).entries()) {
    if (isDefaultsOwnKey(key, base)) continue;
    const env = envConfigForKey(base, key);
    try {
      const backend = backendOfOwnKey(key.provider);
      const provider =
        backend === "openrouter"
          ? await factories.openrouter(env)
          : backend === "openai-compatible"
            ? await factories.openaiCompatible(env)
            : await factories.native(env);
      members.push({ provider, label: `Your ${ownKeyProviderName(key.provider)} key` });
    } catch (cause) {
      logger.warn("inference.own_keys.member_unbuildable", {
        index,
        provider: key.provider,
        error: cause instanceof Error ? cause.name : typeof cause,
      });
    }
  }
  if (list.fallbackToVexInference && list.fallbackModel !== null && base.vexCloudSessionToken !== null) {
    try {
      const provider = await factories.openrouter({
        ...base,
        agentProvider: "vexcloud",
        agentModel: list.fallbackModel,
        openrouterEndpointTag: null,
      });
      members.push({ provider, label: "Vex Inference" });
    } catch (cause) {
      logger.warn("inference.own_keys.vex_fallback_unbuildable", {
        error: cause instanceof Error ? cause.name : typeof cause,
      });
    }
  }
  return members;
}
