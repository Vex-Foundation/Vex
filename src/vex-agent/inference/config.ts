/**
 * Inference configuration — ENV validation at startup.
 *
 * All configurable values come from .env — validated on load, fail fast.
 * Internal technical constants (timeouts, retry params) are NOT from ENV.
 *
 * M9 refactor: AGENT_ range plus default constants moved to
 * `src/lib/agent-config.ts` (single source of truth, shared with
 * vex-app onboarding writers). Engine behavior preserved:
 *  - AGENT_ keys: parse errors aggregated and thrown (combined message).
 *
 * @see Team Standards §16.1 Config as code, §16.2 Validation at startup
 */

import {
  AGENT_CONTEXT_LIMIT,
  AGENT_MAX_OUTPUT_TOKENS,
  AGENT_TEMPERATURE,
  parseAgentEnv,
  parseAgentDbBoundsEnv,
  parseAgentStreamBoundsEnv,
  parseAuxReasoningEffortEnv,
  parseAgentToolReadEnv,
  parseAgentWakeEnv,
  parseAgentWalletReadEnv,
  parseAgentReadProjectionEnv,
  parseApprovalDispatchBackgroundEnv,
  type AgentStreamBounds,
} from "../../lib/agent-config.js";
import { NATIVE_PROVIDER_KEY_ENV, OPENAI_COMPATIBLE_KEY_ENV } from "../../lib/secret-keys.js";
import logger from "@utils/logger.js";
import { checkBaseUrl } from "./openai-compatible/base-url.js";
import {
  OPENAI_COMPATIBLE_PRESET_IDS,
  getOpenAICompatiblePreset,
  isOpenAICompatiblePresetId,
  type OpenAICompatiblePreset,
  type OpenAICompatiblePresetId,
} from "./openai-compatible/presets.js";

// ── ENV-loaded config (validated at startup) ─────────────────────

/**
 * Which inference backend the engine talks to (owner decision D1):
 * `openrouter` is bring-your-own-key, `vexcloud` is the Vex Cloud gateway
 * paid in VEX. Both speak the OpenRouter dialect through one client
 * (`openrouter/client-factory.ts`); they differ in base URL, bearer, and the
 * OpenRouter-only levers (endpoint pins, failover candidates, balance).
 * `openai-compatible` is any Chat Completions endpoint, chosen by a preset
 * (`AGENT_PROVIDER_PRESET`) and, for Custom, a checked `AGENT_BASE_URL`.
 * `anthropic` and `gemini` are the direct adapters: the vendor's own API
 * through its official SDK, with the key from the vendor's own vault slot
 * (`NATIVE_PROVIDER_KEY_ENV`).
 */
export type ProviderType = "openrouter" | "vexcloud" | "openai-compatible" | NativeProviderType;

/** The direct adapters, each speaking its vendor's own API. */
export const NATIVE_PROVIDER_TYPES = ["anthropic", "gemini"] as const;
export type NativeProviderType = (typeof NATIVE_PROVIDER_TYPES)[number];

export function isNativeProviderType(value: unknown): value is NativeProviderType {
  return typeof value === "string" && (NATIVE_PROVIDER_TYPES as readonly string[]).includes(value);
}

export interface EnvConfig {
  /** Explicit provider choice — auto-detected if not set */
  agentProvider: ProviderType | null;
  /** Context window size in tokens */
  contextLimit: number;
  /** OpenRouter API key — required if provider=openrouter */
  openrouterApiKey: string | null;
  /**
   * Vex Cloud session bearer (`VEX_CLOUD_SESSION_TOKEN`, vault-mirrored) -
   * required if provider=vexcloud. A SECRET: never logged, never in a URL.
   */
  vexCloudSessionToken: string | null;
  /** Model ID — required for OpenRouter */
  agentModel: string | null;
  /**
   * Optional pinned OpenRouter endpoint `tag` (`OPENROUTER_ENDPOINT_TAG`),
   * written by the wizard's provider select. `null` ⇒ "Auto": OpenRouter's own
   * routing, which is also the only mode where its sticky `session_id` applies.
   * Never validated against a list here — the wizard authorises the tag before
   * persisting it.
   *
   * CONTRACT CHANGED 2026-07-29 (owner decision). This used to read "an
   * endpoint that later disappears must surface as a loud routing failure, not
   * a silent fallback". It no longer does, and leaving that sentence next to
   * the current code would be worse than either behaviour. The pin is now a
   * STARTING point, not a wall: after two consecutive CAPACITY failures a
   * session switches once, to the sibling endpoint of the same model with the
   * highest uptime, and stays there for the rest of the session. The switch is
   * neither silent nor unbounded — it is logged, persisted to
   * `session_endpoint_switches` (migration 059), and the serving endpoint of
   * every request is recorded in `usage_log.serving_provider`.
   *
   * What did NOT change: a non-capacity failure (400/401/402/`content policy`/
   * `context_length_exceeded`) still fails loudly on attempt one, and so does a
   * 429 whose `limit_source` names our own account. See
   * `openrouter/endpoint-failover.ts` for the whole policy.
   */
  openrouterEndpointTag: string | null;
  /** Sampling temperature — OpenRouter only */
  temperature: number | null;
  /** Max output tokens per response */
  maxOutputTokens: number;
  /** Kairos stream bounds (Phase 2B), ms; 0 disables a bound. */
  streamBounds: AgentStreamBounds;
  /**
   * OpenAI-compatible preset (`AGENT_PROVIDER_PRESET`). `null` unless the
   * provider is `openai-compatible`.
   */
  providerPreset: OpenAICompatiblePresetId | null;
  /**
   * The normalised address the OpenAI-compatible provider calls: the preset's
   * own, or for Custom the `AGENT_BASE_URL` the address rule accepted
   * (`openai-compatible/base-url.ts`). `null` unless the provider is
   * `openai-compatible`.
   */
  baseUrl: string | null;
  /**
   * The selected preset's model key, read from that preset's own vault key
   * (`OPENAI_COMPATIBLE_KEY_ENV`). A SECRET: never logged, never in a URL.
   * `null` when absent, which only a keyless preset accepts.
   */
  openAICompatibleApiKey: string | null;
  /**
   * The context window the user gave, or the vendor's model list reported,
   * for a model the bundled price table does not know
   * (`AGENT_MODEL_CONTEXT_WINDOW`). `null` when not set. Read only by the
   * OpenAI-compatible provider and the direct adapters.
   */
  modelContextWindow: number | null;
  /**
   * A direct adapter's model key, read from that vendor's own vault slot
   * (`NATIVE_PROVIDER_KEY_ENV`). `null` unless the provider is `anthropic` or
   * `gemini`. A SECRET: never logged, never in a URL.
   */
  nativeApiKey: string | null;
}

const VALID_PROVIDERS = new Set<string>(["openrouter", "vexcloud", "openai-compatible", ...NATIVE_PROVIDER_TYPES]);

/** Bounds for `AGENT_MODEL_CONTEXT_WINDOW`: the same as `AGENT_CONTEXT_LIMIT`. */
const MODEL_CONTEXT_WINDOW_MIN = AGENT_CONTEXT_LIMIT.min;
const MODEL_CONTEXT_WINDOW_MAX = AGENT_CONTEXT_LIMIT.max;

/** Longest echo of a bad preset value in a startup error. */
const MAX_ECHOED_VALUE_CHARS = 64;

type EnvReader = Readonly<Record<string, string | undefined>>;

function presentValue(env: EnvReader, key: string): string | null {
  const value = env[key]?.trim();
  return value === undefined || value.length === 0 ? null : value;
}

/** The preset `AGENT_PROVIDER_PRESET` names, or `null` when unset or unknown. */
function presetFromEnv(env: EnvReader): OpenAICompatiblePreset | null {
  const raw = presentValue(env, "AGENT_PROVIDER_PRESET")?.toLowerCase() ?? null;
  return isOpenAICompatiblePresetId(raw) ? getOpenAICompatiblePreset(raw) : null;
}

/**
 * The address an OpenAI-compatible preset calls: its own fixed one, or for
 * Custom the `AGENT_BASE_URL` the address rule accepts (https anywhere, http
 * only on `localhost` or `127.0.0.1`). `null` when Custom has no acceptable
 * address. A non-Custom preset ignores `AGENT_BASE_URL`: its address is part
 * of the preset.
 */
export function resolveOpenAICompatibleBaseUrl(
  preset: OpenAICompatiblePreset,
  env: EnvReader = process.env,
): string | null {
  if (preset.baseUrl !== null) return preset.baseUrl;
  const raw = presentValue(env, "AGENT_BASE_URL");
  if (raw === null) return null;
  const checked = checkBaseUrl(raw);
  return checked.ok ? checked.url : null;
}

/** The selected preset's model key from its own vault key, or `null`. */
export function openAICompatibleApiKey(
  preset: OpenAICompatiblePreset,
  env: EnvReader = process.env,
): string | null {
  return presentValue(env, OPENAI_COMPATIBLE_KEY_ENV[preset.id]);
}

/** A direct adapter's model key from its own vault slot, or `null`. */
export function nativeProviderApiKey(
  provider: NativeProviderType,
  env: EnvReader = process.env,
): string | null {
  return presentValue(env, NATIVE_PROVIDER_KEY_ENV[provider]);
}

/**
 * Whether the OpenAI-compatible selection can run: a known preset, an
 * address (Custom's must pass the address rule) and, for a preset that needs
 * one, its own key.
 */
function isOpenAICompatibleConfigured(env: EnvReader): boolean {
  const preset = presetFromEnv(env);
  if (preset === null) return false;
  if (resolveOpenAICompatibleBaseUrl(preset, env) === null) return false;
  return preset.keyRequirement === "optional" || openAICompatibleApiKey(preset, env) !== null;
}

/**
 * The backend the engine resolves to, read the way the registry reads it:
 * an explicit `AGENT_PROVIDER` wins; with none set it is OpenRouter (the
 * key-presence fallback). An unrecognised explicit value is `null`: the
 * registry refuses to start on it, so nothing may treat it as configured.
 */
export function resolveInferenceMode(env: EnvReader = process.env): ProviderType | null {
  const raw = env.AGENT_PROVIDER?.trim().toLowerCase();
  if (raw === undefined || raw.length === 0) return "openrouter";
  return VALID_PROVIDERS.has(raw) ? (raw as ProviderType) : null;
}

/**
 * THE gate every background worker asks before it claims work that needs a
 * model call: is an inference backend configured AND credentialed right now?
 *
 *   - a model is always required (`AGENT_MODEL`);
 *   - OpenRouter needs its key (`OPENROUTER_API_KEY`);
 *   - Vex Cloud needs a session bearer (`VEX_CLOUD_SESSION_TOKEN`);
 *   - OpenAI-compatible needs a known preset (`AGENT_PROVIDER_PRESET`), an
 *     acceptable address, and the preset's own key when the preset needs one;
 *   - Anthropic and Gemini need their own key (`ANTHROPIC_API_KEY`,
 *     `GEMINI_API_KEY`).
 *
 * Both credentials live in the vault and are mirrored into env only while it
 * is unlocked, so a locked vault answers `false` and the workers stay idle
 * instead of constructing a provider that throws. Replaces six inline
 * `OPENROUTER_API_KEY && AGENT_MODEL` checks that could not see Vex Cloud.
 */
export function isInferenceConfigured(env: EnvReader = process.env): boolean {
  if (presentValue(env, "AGENT_MODEL") === null) return false;
  const mode = resolveInferenceMode(env);
  switch (mode) {
    case "openrouter":
      return presentValue(env, "OPENROUTER_API_KEY") !== null;
    case "vexcloud":
      return presentValue(env, "VEX_CLOUD_SESSION_TOKEN") !== null;
    case "openai-compatible":
      return isOpenAICompatibleConfigured(env);
    case "anthropic":
    case "gemini":
      return nativeProviderApiKey(mode, env) !== null;
    case null:
      return false;
  }
}

/**
 * Load and validate all inference ENV variables.
 * Fail fast on invalid values — agent should not start with bad config.
 */
export function loadEnvConfig(): EnvConfig {
  const errors: string[] = [];

  // AGENT_PROVIDER (optional — auto-detected). Local validation —
  // this field is not in agent-config.ts because it's an enum, not a
  // numeric range.
  const rawProvider = process.env.AGENT_PROVIDER?.toLowerCase().trim() ?? null;
  let agentProvider: ProviderType | null = null;
  if (rawProvider !== null) {
    if (!VALID_PROVIDERS.has(rawProvider)) {
      errors.push(
        `AGENT_PROVIDER="${rawProvider.slice(0, MAX_ECHOED_VALUE_CHARS)}" is invalid. ` +
          "Must be: openrouter, vexcloud, openai-compatible, anthropic or gemini",
      );
    } else {
      agentProvider = rawProvider as ProviderType;
    }
  }

  // OPENROUTER_API_KEY + AGENT_MODEL — strings, no numeric validation.
  const openrouterApiKey = process.env.OPENROUTER_API_KEY?.trim() ?? null;
  const rawCloudToken = process.env.VEX_CLOUD_SESSION_TOKEN?.trim() ?? "";
  const vexCloudSessionToken = rawCloudToken.length > 0 ? rawCloudToken : null;
  const agentModel = process.env.AGENT_MODEL?.trim() ?? null;
  const rawEndpointTag = process.env.OPENROUTER_ENDPOINT_TAG?.trim() ?? "";
  const openrouterEndpointTag = rawEndpointTag.length > 0 ? rawEndpointTag : null;

  // AGENT_CONTEXT_LIMIT / AGENT_MAX_OUTPUT_TOKENS / AGENT_TEMPERATURE —
  // delegated to shared parser (returns collected ParseErrors so we
  // preserve the "throw all at once" engine contract).
  const agentParse = parseAgentEnv(process.env);
  const boundsParse = parseAgentStreamBoundsEnv(process.env);
  // DB bounds are consumed by the pool modules (`db/pool-config.ts`), which
  // fall back to defaults on their own; validating them here makes a bad
  // value fail startup loudly like every other AGENT_* field.
  const dbBoundsParse = parseAgentDbBoundsEnv(process.env);
  // Same for the read-dispatch bounds, consumed per dispatch by
  // `tools/read-dispatch-bounds.ts`.
  const toolReadParse = parseAgentToolReadEnv(process.env);
  // Same for the wake concurrency, read once by the wake executor at start.
  const wakeParse = parseAgentWakeEnv(process.env);
  // And the WalletBalances leg bounds, read per call by
  // `tools/internal/wallet/leg-bounds.ts`.
  const walletReadParse = parseAgentWalletReadEnv(process.env);
  // And the P-6 read projection switch, read per answer by
  // `tools/protocols/dexscreener/row-projection.ts`.
  const readProjectionParse = parseAgentReadProjectionEnv(process.env);
  // And the K-2 B2 background approve switch, read per approve by the
  // approvals IPC handler (`vex-app/src/main/ipc/approvals/_dispatch-background.ts`).
  const dispatchBackgroundParse = parseApprovalDispatchBackgroundEnv(process.env);
  for (const e of [
    ...readProjectionParse.errors,
    ...dispatchBackgroundParse.errors,
    ...agentParse.errors,
    ...boundsParse.errors,
    ...dbBoundsParse.errors,
    ...toolReadParse.errors,
    ...wakeParse.errors,
    ...walletReadParse.errors,
  ]) {
    if (e.reason === "out_of_range") {
      errors.push(
        `${e.key}="${e.raw}" is invalid. Must be ${e.detail?.min ?? "?"}-${e.detail?.max ?? "?"}`,
      );
    } else {
      errors.push(`${e.key}="${e.raw}" is invalid. Must be a number`);
    }
  }

  // OpenAI-compatible selection: preset, address, key and the user-given
  // context window. Read only when that provider is chosen, so a stale value
  // left behind by an earlier choice never stops OpenRouter or Vex Cloud.
  let providerPreset: OpenAICompatiblePresetId | null = null;
  let baseUrl: string | null = null;
  let openAICompatibleKey: string | null = null;
  let modelContextWindow: number | null = null;
  if (agentProvider === "openai-compatible") {
    const rawPreset = process.env.AGENT_PROVIDER_PRESET?.trim().toLowerCase() ?? "";
    if (rawPreset.length === 0) {
      errors.push("AGENT_PROVIDER_PRESET is required when AGENT_PROVIDER=openai-compatible");
    } else if (!isOpenAICompatiblePresetId(rawPreset)) {
      errors.push(
        `AGENT_PROVIDER_PRESET="${rawPreset.slice(0, MAX_ECHOED_VALUE_CHARS)}" is invalid. ` +
          `Must be one of: ${OPENAI_COMPATIBLE_PRESET_IDS.join(", ")}`,
      );
    } else {
      const preset = getOpenAICompatiblePreset(rawPreset);
      providerPreset = preset.id;
      if (preset.baseUrl !== null) {
        baseUrl = preset.baseUrl;
      } else {
        // Never echo the address: a userinfo address carries a credential.
        const rawBaseUrl = process.env.AGENT_BASE_URL?.trim() ?? "";
        const checked = checkBaseUrl(rawBaseUrl);
        if (checked.ok) baseUrl = checked.url;
        else errors.push(`AGENT_BASE_URL is invalid for the Custom endpoint (${checked.reason})`);
      }
      openAICompatibleKey = openAICompatibleApiKey(preset);
    }
  }

  // A direct adapter's key, from its vendor's own slot. Read only when that
  // adapter is chosen.
  const nativeApiKey = isNativeProviderType(agentProvider) ? nativeProviderApiKey(agentProvider) : null;

  if (agentProvider === "openai-compatible" || isNativeProviderType(agentProvider)) {
    const rawWindow = process.env.AGENT_MODEL_CONTEXT_WINDOW?.trim() ?? "";
    if (rawWindow.length > 0) {
      const parsed = /^\d+$/.test(rawWindow) ? Number(rawWindow) : Number.NaN;
      if (
        !Number.isSafeInteger(parsed) ||
        parsed < MODEL_CONTEXT_WINDOW_MIN ||
        parsed > MODEL_CONTEXT_WINDOW_MAX
      ) {
        errors.push(
          `AGENT_MODEL_CONTEXT_WINDOW="${rawWindow.slice(0, MAX_ECHOED_VALUE_CHARS)}" is invalid. ` +
            `Must be ${MODEL_CONTEXT_WINDOW_MIN}-${MODEL_CONTEXT_WINDOW_MAX}`,
        );
      } else {
        modelContextWindow = parsed;
      }
    }
  }

  // Background-call reasoning effort (E-1). Read per call by
  // `reasoning-effort.ts`; validated here so a typo fails startup loudly.
  const auxEffortParse = parseAuxReasoningEffortEnv(process.env);
  if (auxEffortParse.error !== null) errors.push(auxEffortParse.error);

  if (errors.length > 0) {
    for (const err of errors) {
      logger.error("inference.config.validation_failed", { error: err });
    }
    throw new Error(`Inference config validation failed:\n${errors.join("\n")}`);
  }

  return {
    agentProvider,
    contextLimit: agentParse.value.contextLimit,
    openrouterApiKey,
    vexCloudSessionToken,
    agentModel,
    openrouterEndpointTag,
    temperature: agentParse.value.temperature,
    maxOutputTokens: agentParse.value.maxOutputTokens,
    streamBounds: boundsParse.value,
    providerPreset,
    baseUrl,
    openAICompatibleApiKey: openAICompatibleKey,
    modelContextWindow,
    nativeApiKey,
  };
}

// ── Re-exports of public field metadata ──────────────────────────
// vex-app onboarding imports from `src/lib/agent-config.ts` directly.
// These are kept here for
// backward compatibility with any in-tree consumer that already
// imports from this module.
export { AGENT_CONTEXT_LIMIT, AGENT_MAX_OUTPUT_TOKENS, AGENT_TEMPERATURE };

// ── Internal constants (not from ENV — technical invariants) ─────

/** Streaming inference timeout (5 min) */
export const INFERENCE_TIMEOUT_MS = 300_000;

/** Non-streaming inference timeout (2 min) */
export const INFERENCE_SIMPLE_TIMEOUT_MS = 120_000;

/** Balance cache TTL (30s) */
export const BALANCE_CACHE_TTL_MS = 30_000;

/**
 * Model config (pricing) cache TTL (1h). `loadConfig()` runs per turn but the
 * underlying `/models` pricing is stable, so a successful fetch is reused for
 * this long before a refresh. Bounds cost-estimate staleness while removing the
 * per-turn `/models` round-trip (F4). Pricing here feeds cost accounting only.
 */
export const MODEL_CONFIG_CACHE_TTL_MS = 3_600_000;

/**
 * Minimum gap between `/models` refresh attempts while serving a STALE last-good
 * config after a transient metadata failure (F4). Prevents every subsequent turn
 * from blocking on a failing `/models` refetch during an OpenRouter outage — we
 * serve the last-good config immediately and re-attempt at most this often.
 */
export const MODEL_CONFIG_STALE_RETRY_MS = 30_000;

/**
 * Models whose config the provider caches at once (F06). A session may run
 * any catalogue model, so the `loadConfig` cache is keyed by model id; 16
 * covers every model a desktop user plausibly rotates through in an hour, and
 * an evicted entry only costs one `/models` read on its next turn.
 */
export const MODEL_CONFIG_CACHE_MAX_ENTRIES = 16;

/** OpenRouter app URL for rankings */
export const OPENROUTER_APP_URL = "https://vexlabs.ai";

/** OpenRouter app display name */
export const OPENROUTER_APP_TITLE = "Vex Agent";

/** OpenRouter app category */
export const OPENROUTER_APP_CATEGORY = "cli-agent";

/** OpenRouter low balance threshold (USD) */
export const OPENROUTER_LOW_BALANCE_USD = 5.0;

/** OpenRouter SDK timeout (5 min) */
export const OPENROUTER_SDK_TIMEOUT_MS = 300_000;

/** Retry: max attempts for inference calls */
export const INFERENCE_MAX_RETRIES = 2;

/** Retry: initial backoff delay */
export const INFERENCE_BASE_DELAY_MS = 2000;

/** Retry: max backoff delay */
export const INFERENCE_MAX_DELAY_MS = 15_000;
