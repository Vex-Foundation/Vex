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
 *
 * A CHAT'S CHOSEN KEY (VEX Cloud's per-chat key) is built by the same
 * `providerForKey`, and the keys behind it follow Cloud's order
 * (`resolveUserKeyModel`: the picked key, then the rest, default first):
 * `buildChosenKeyMembers`. `providerForKey` is the one place a key's kind
 * becomes a provider, so a new kind slots in there and nowhere else.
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
  const keys = backupKeys(list).filter((key) => !isDefaultsOwnKey(key, base));
  return [...(await keyMembers(base, keys, factories)), ...(await vexFallbackMember(base, list, factories))];
}

/** The name a notice gives a key: "Your Groq key". */
export function ownKeyLabel(key: OwnModelKey): string {
  return `Your ${ownKeyProviderName(key.provider)} key`;
}

/**
 * The provider one key runs on, on its own model. THE place a key's kind
 * becomes a provider: a direct adapter adds its branch here. Throws when the
 * key cannot be built (a malformed address, a missing key).
 */
export async function providerForKey(
  base: EnvConfig,
  key: OwnModelKey,
  factories: MemberFactories = defaultFactories,
): Promise<InferenceProvider> {
  const env = envConfigForKey(base, key);
  const backend = backendOfOwnKey(key.provider);
  return backend === "openrouter"
    ? factories.openrouter(env)
    : backend === "openai-compatible"
      ? factories.openaiCompatible(env)
      : factories.native(env);
}

/** Vex Inference on `model`, for a signed-in user; throws when it cannot be built. */
export async function vexInferenceProvider(
  base: EnvConfig,
  model: string,
  factories: MemberFactories = defaultFactories,
): Promise<InferenceProvider> {
  return factories.openrouter({ ...base, agentProvider: "vexcloud", agentModel: model, openrouterEndpointTag: null });
}

async function keyMembers(
  base: EnvConfig,
  keys: readonly OwnModelKey[],
  factories: MemberFactories,
): Promise<FailoverMember[]> {
  const members: FailoverMember[] = [];
  for (const [index, key] of keys.entries()) {
    try {
      members.push({ provider: await providerForKey(base, key, factories), label: ownKeyLabel(key) });
    } catch (cause) {
      logger.warn("inference.own_keys.member_unbuildable", {
        index,
        provider: key.provider,
        error: cause instanceof Error ? cause.name : typeof cause,
      });
    }
  }
  return members;
}

/** Vex Inference behind every key, only when the user turned Fallback on and is signed in. */
async function vexFallbackMember(
  base: EnvConfig,
  list: OwnModelKeys,
  factories: MemberFactories,
): Promise<FailoverMember[]> {
  if (!list.fallbackToVexInference || list.fallbackModel === null || base.vexCloudSessionToken === null) return [];
  try {
    return [{ provider: await vexInferenceProvider(base, list.fallbackModel, factories), label: "Vex Inference" }];
  } catch (cause) {
    logger.warn("inference.own_keys.vex_fallback_unbuildable", {
      error: cause instanceof Error ? cause.name : typeof cause,
    });
    return [];
  }
}

/** Whether two keys reach the same account: a refusal on one is a refusal on the other. */
function sameAccount(a: OwnModelKey, b: OwnModelKey): boolean {
  return a.provider === b.provider && a.apiKey === b.apiKey && a.baseUrl === b.baseUrl;
}

/**
 * The members behind a chat's CHOSEN key, in the order a turn tries them:
 * the default key first, then the other verified keys in list order (VEX
 * Cloud's `resolveUserKeyModel` order), then Vex Inference when Fallback is
 * on. A key on the chosen key's own account is skipped, so a refused call is
 * never sent to the same account again. Each member runs its own model.
 */
export async function buildChosenKeyMembers(
  base: EnvConfig,
  list: OwnModelKeys,
  chosen: OwnModelKey,
  factories: MemberFactories = defaultFactories,
): Promise<FailoverMember[]> {
  const verified = list.keys.filter((key) => key.status === "verified" && !sameAccount(key, chosen));
  const ordered = [
    ...verified.filter((key) => key.id === list.defaultId),
    ...verified.filter((key) => key.id !== list.defaultId),
  ];
  return [...(await keyMembers(base, ordered, factories)), ...(await vexFallbackMember(base, list, factories))];
}
