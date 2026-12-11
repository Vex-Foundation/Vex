/**
 * Provider env-state probe (M10).
 *
 * Mirrors the engine's runtime resolution so the wizard's skip card
 * reflects what the engine will actually pick at next startup:
 *
 *   1. If `AGENT_PROVIDER` is set to "openrouter" or "vexcloud" explicitly → use it.
 *   2. Else if OpenRouter key in vault + `AGENT_MODEL` both present → openrouter.
 *   3. Else → null (not configured).
 *
 * `configured` = `name !== null` AND prerequisites met:
 *   - openrouter: OPENROUTER_API_KEY + AGENT_MODEL both present.
 *   - vexcloud: a stored Vex Cloud session + AGENT_MODEL both present.
 *   - openai-compatible: a known AGENT_PROVIDER_PRESET, AGENT_MODEL, an
 *     address (the preset's own, or a Custom AGENT_BASE_URL that passes the
 *     address rule) and, for a preset that needs one, the preset's key in
 *     the vault. The key is reported only as present or not.
 *   - anthropic / gemini (a direct provider): its own key in the vault and
 *     AGENT_MODEL.
 *
 * `modelLabel`:
 *   - openrouter → AGENT_MODEL value (or null if missing). Capped at 200
 *     chars defensively.
 */

import { readEnvValue } from "./env-state.js";
import {
  MODEL_CONTEXT_WINDOW_MAX,
  MODEL_CONTEXT_WINDOW_MIN,
  NATIVE_PROVIDER_KEY_NAMES,
  OPENAI_COMPATIBLE_KEY_NAMES,
  OPENAI_COMPATIBLE_PRESETS,
  PROVIDER_ENDPOINT_TAG_ENV_KEY,
  checkOpenAICompatibleBaseUrl,
  openAICompatiblePresetIdSchema,
} from "@shared/schemas/provider.js";
import type { ProviderState } from "@shared/schemas/onboarding.js";
import { log } from "../logger/index.js";
import { getUnlockedSecretPresence } from "../secrets/session.js";

const MAX_MODEL_LABEL = 200;

function capLabel(value: string | null): string | null {
  if (value === null) return null;
  return value.length > MAX_MODEL_LABEL
    ? value.slice(0, MAX_MODEL_LABEL)
    : value;
}

/** `AGENT_MODEL_CONTEXT_WINDOW` as a bounded integer, or `null`. */
function parseContextWindow(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw.trim())) return null;
  const value = Number.parseInt(raw.trim(), 10);
  return value >= MODEL_CONTEXT_WINDOW_MIN && value <= MODEL_CONTEXT_WINDOW_MAX ? value : null;
}

async function probeOpenAICompatible(
  envPath: string,
  modelValue: string | null,
  secrets: Readonly<Partial<Record<string, boolean>>>,
): Promise<ProviderState> {
  const [presetValue, baseUrlValue, windowValue] = await Promise.all([
    readEnvValue(envPath, "AGENT_PROVIDER_PRESET"),
    readEnvValue(envPath, "AGENT_BASE_URL"),
    readEnvValue(envPath, "AGENT_MODEL_CONTEXT_WINDOW"),
  ]);
  const presetParse = openAICompatiblePresetIdSchema.safeParse(presetValue?.trim().toLowerCase());
  if (!presetParse.success) {
    // Same as the engine: no known preset, no provider.
    return {
      configured: false,
      name: "openai-compatible",
      modelLabel: capLabel(modelValue),
      endpointTag: null,
      preset: null,
      baseUrl: null,
      contextWindow: null,
      keyStored: false,
    };
  }
  const preset = OPENAI_COMPATIBLE_PRESETS[presetParse.data];
  let baseUrl = preset.baseUrl;
  if (baseUrl === null && baseUrlValue !== null) {
    const checked = checkOpenAICompatibleBaseUrl(baseUrlValue);
    baseUrl = checked.ok ? checked.url : null;
  }
  const keyStored = secrets[OPENAI_COMPATIBLE_KEY_NAMES[preset.id]] === true;
  return {
    configured:
      modelValue !== null && baseUrl !== null && (preset.keyRequirement === "optional" || keyStored),
    name: "openai-compatible",
    modelLabel: capLabel(modelValue),
    endpointTag: null,
    preset: preset.id,
    baseUrl,
    contextWindow: parseContextWindow(windowValue),
    keyStored,
  };
}

export async function probeProvider(envPath: string): Promise<ProviderState> {
  const [secretPresence, modelValue, agentProvider, endpointTagValue] =
    await Promise.all([
      getUnlockedSecretPresence(),
      readEnvValue(envPath, "AGENT_MODEL"),
      readEnvValue(envPath, "AGENT_PROVIDER"),
      readEnvValue(envPath, PROVIDER_ENDPOINT_TAG_ENV_KEY),
    ]);
  const hasOpenRouterKey = secretPresence.secrets.OPENROUTER_API_KEY === true;
  const hasVexCloudSession = secretPresence.secrets.VEX_CLOUD_SESSION_TOKEN === true;
  // Routing label only — read straight from `.env`, capped like the model
  // label so a hand-edited file cannot push an unbounded string across IPC.
  const endpointTag = capLabel(endpointTagValue);

  // Step 1: explicit AGENT_PROVIDER wins.
  // Bogus explicit value → engine logs error + returns null + agent won't
  // start. Mirror that here: don't fall through to fallback when user
  // explicitly chose an unsupported provider — otherwise the wizard
  // skip-card would say "openrouter configured" while the engine refuses
  // to start.
  if (agentProvider !== null) {
    if (agentProvider === "vexcloud") {
      // Vex Cloud: the credential is the stored session. Routing pins are an
      // OpenRouter lever the engine ignores here, so none is reported.
      return {
        configured: hasVexCloudSession && modelValue !== null,
        name: "vexcloud",
        modelLabel: capLabel(modelValue),
        endpointTag: null,
      };
    }
    if (agentProvider === "openai-compatible") {
      return probeOpenAICompatible(envPath, modelValue, secretPresence.secrets);
    }
    if (agentProvider === "anthropic" || agentProvider === "gemini") {
      const keyStored = secretPresence.secrets[NATIVE_PROVIDER_KEY_NAMES[agentProvider]] === true;
      return {
        configured: keyStored && modelValue !== null,
        name: agentProvider,
        modelLabel: capLabel(modelValue),
        endpointTag: null,
        contextWindow: parseContextWindow(await readEnvValue(envPath, "AGENT_MODEL_CONTEXT_WINDOW")),
        keyStored,
      };
    }
    if (agentProvider === "openrouter") {
      const openrouterReady = hasOpenRouterKey && modelValue !== null;
      return {
        configured: openrouterReady,
        name: "openrouter",
        modelLabel: capLabel(modelValue),
        endpointTag,
      };
    }
    // Explicit but unsupported (e.g. `AGENT_PROVIDER=bogus`) — fail closed.
    // Don't log the raw value; env values are not secrets by contract but
    // get misused. Codex turn 6 YELLOW.
    log.warn(
      `[provider-state] AGENT_PROVIDER is set to an unsupported value; treating as not configured`,
    );
    return { configured: false, name: null, modelLabel: null, endpointTag: null };
  }

  // Step 2: fallback to key+model → openrouter.
  if (hasOpenRouterKey && modelValue !== null) {
    return {
      configured: true,
      name: "openrouter",
      modelLabel: capLabel(modelValue),
      endpointTag,
    };
  }

  // Step 3: not configured. A stale pin from a previous configuration is
  // reported as absent — there is no active routing to describe.
  return { configured: false, name: null, modelLabel: null, endpointTag: null };
}
