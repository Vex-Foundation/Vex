/**
 * Provider registry — resolves and caches the active inference provider.
 *
 * Resolution priority:
 * 1. AGENT_PROVIDER env (explicit choice: `openrouter`, `vexcloud`,
 *    `openai-compatible`, or a direct adapter: `anthropic`, `gemini`)
 * 2. OPENROUTER_API_KEY present → OpenRouter
 * 3. null (agent won't start)
 *
 * The resolved provider is the user's DEFAULT key. When the user keeps more
 * keys (`OWN_MODEL_KEYS`, Settings > Models), the conversational provider
 * resolved here is wrapped in the key failover (`key-failover.ts`); the fresh
 * background providers of `createProviderFromEnv` never are.
 *
 * Both backends are served by `OpenRouterProvider`: Vex Cloud speaks the
 * OpenRouter dialect, and the provider's constructor picks the base URL and
 * the explicit bearer per mode (`openrouter/client-factory.ts`).
 */

import type { InferenceProvider } from "./types.js";
import { loadEnvConfig } from "./config.js";
import logger from "@utils/logger.js";

/**
 * Put the user's other verified keys (and Vex Inference, with Fallback on)
 * behind the resolved default, for the conversational provider only
 * (`key-failover.ts`). With nothing behind it the default is returned as it
 * is, so a single-key or Vex Inference setup runs exactly as before. A
 * failure here never stops the default: it is logged and the default runs
 * alone.
 */
async function withOwnKeyFailover(primary: InferenceProvider): Promise<InferenceProvider> {
  try {
    const { ownModelKeysFromEnv } = await import("./own-keys.js");
    const list = ownModelKeysFromEnv();
    if (list.keys.length < 2 && !list.fallbackToVexInference) return primary;
    const { buildFailoverMembers } = await import("./own-key-members.js");
    const members = await buildFailoverMembers(loadEnvConfig(), list, primary.id);
    if (members.length === 0) return primary;
    const { KeyFailoverProvider } = await import("./key-failover.js");
    logger.info("inference.registry.key_failover", { provider: primary.id, backups: members.length });
    return new KeyFailoverProvider(primary, members);
  } catch (err) {
    logger.warn("inference.registry.key_failover_failed", {
      error: err instanceof Error ? err.name : typeof err,
    });
    return primary;
  }
}

// ── Lazy imports (avoid loading unused provider dependencies) ────

async function createOpenRouterProvider(): Promise<InferenceProvider> {
  const { OpenRouterProvider } = await import("./openrouter.js");
  return new OpenRouterProvider();
}

async function createOpenAICompatibleProvider(): Promise<InferenceProvider> {
  const { OpenAICompatibleProvider } = await import("./openai-compatible/provider.js");
  return new OpenAICompatibleProvider();
}

async function createAnthropicProvider(): Promise<InferenceProvider> {
  const { AnthropicProvider } = await import("./anthropic/provider.js");
  return new AnthropicProvider();
}

async function createGeminiProvider(): Promise<InferenceProvider> {
  const { GeminiProvider } = await import("./gemini/provider.js");
  return new GeminiProvider();
}

const PROVIDER_FACTORIES: Record<string, () => Promise<InferenceProvider>> = {
  "openrouter": createOpenRouterProvider,
  // Same class, mode-aware construction: the constructor reads
  // AGENT_PROVIDER=vexcloud and builds the Vex Cloud client.
  "vexcloud": createOpenRouterProvider,
  // Any Chat Completions endpoint, chosen by AGENT_PROVIDER_PRESET.
  "openai-compatible": createOpenAICompatibleProvider,
  // The direct adapters: the vendor's own API through its official SDK.
  "anthropic": createAnthropicProvider,
  "gemini": createGeminiProvider,
};

// ── Fresh, uncached providers for background work ───────────────

/**
 * Build the provider the environment selects, FRESH on every call, with no
 * cache and no singleton.
 *
 * For background work (compaction, the memory judge, entity extraction, the
 * regime classifier): each call re-reads `process.env`, which the secret vault
 * populates on unlock and scrubs on lock. Reusing a cached provider would pin
 * the worker to whatever credentials and model existed at first use, so a
 * vault unlock or a model change would not take effect until the app
 * restarted.
 *
 * `AGENT_PROVIDER` picks the factory; unset means OpenRouter, exactly as the
 * background callers' own `new OpenRouterProvider()` did. THROWS when the
 * selected provider cannot be built (a missing credential or `AGENT_MODEL`, or
 * an unknown provider name), so a background caller fails its item and
 * retries rather than running on nothing. Callers ask
 * `isInferenceConfigured()` first.
 */
export async function createProviderFromEnv(): Promise<InferenceProvider> {
  const { agentProvider } = loadEnvConfig();
  const name = agentProvider ?? "openrouter";
  const factory = PROVIDER_FACTORIES[name];
  if (!factory) {
    throw new Error(`No inference provider factory for AGENT_PROVIDER="${name}"`);
  }
  return factory();
}

// ── Singleton cache with concurrency-safe dedup ─────────────────
//
// `cachedProvider` is the post-resolve happy-path read. `inFlight` dedups
// the FIRST resolve when multiple sessions hit a null cache concurrently;
// without dedup, parallel sessions could each instantiate their own provider
// before the first commits the cache.
//
// `generation` invalidates pending in-flight resolves on `resetProvider()`
// / `switchProvider()`: if generation moves between the start of a resolve
// and its commit, the resolve does NOT write to `cachedProvider` — a new
// resolve fires with the post-reset env.

let generation = 0;
let cachedProvider: InferenceProvider | null = null;
let inFlight: { gen: number; promise: Promise<InferenceProvider | null> } | null = null;

async function doResolve(): Promise<InferenceProvider | null> {
  const envConfig = loadEnvConfig();

  // 1. Explicit env var — fail fast on misconfiguration
  if (envConfig.agentProvider) {
    const factory = PROVIDER_FACTORIES[envConfig.agentProvider];
    if (!factory) {
      logger.error("inference.registry.unknown_provider", {
        provider: envConfig.agentProvider,
        supported: Object.keys(PROVIDER_FACTORIES),
      });
      return null;
    }
    try {
      const provider = await factory();
      logger.info("inference.registry.resolved", {
        provider: envConfig.agentProvider,
        source: "AGENT_PROVIDER",
      });
      return withOwnKeyFailover(provider);
    } catch (err) {
      logger.error("inference.registry.init_failed", {
        provider: envConfig.agentProvider,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  // 2. OpenRouter API key present
  if (envConfig.openrouterApiKey) {
    try {
      const provider = await createOpenRouterProvider();
      logger.info("inference.registry.resolved", {
        provider: "openrouter",
        source: "OPENROUTER_API_KEY",
      });
      return withOwnKeyFailover(provider);
    } catch (err) {
      logger.warn("inference.registry.openrouter_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  logger.error("inference.registry.none_configured", {
    hint: "Configure OpenRouter (OPENROUTER_API_KEY) or Vex Cloud, and AGENT_MODEL",
  });
  return null;
}

/**
 * Resolve which provider to use based on ENV config.
 * Returns null if no provider is configured — agent should not start.
 *
 * Concurrency-safe: parallel callers share the same in-flight promise so
 * only one provider instance is created on first resolve. A `resetProvider()`
 * mid-flight invalidates the pending result via the generation token.
 */
export async function resolveProvider(): Promise<InferenceProvider | null> {
  if (cachedProvider) return cachedProvider;
  if (inFlight && inFlight.gen === generation) return inFlight.promise;

  const myGen = generation;
  const promise = doResolve().then((provider) => {
    // Commit cache only if no reset/switch happened while we were resolving.
    if (provider && myGen === generation) {
      cachedProvider = provider;
    }
    return provider;
  }).finally(() => {
    if (inFlight && inFlight.gen === myGen) {
      inFlight = null;
    }
  });
  inFlight = { gen: myGen, promise };
  return promise;
}

/** Get the cached provider. Must call resolveProvider() first. */
export function getActiveProvider(): InferenceProvider | null {
  return cachedProvider;
}

/**
 * Reset the cached provider. Used by `switchProvider()` for in-process
 * provider toggling and by tests that want a clean cache between cases.
 * The next `resolveProvider()` will re-read `process.env`.
 *
 * Bumping `generation` ensures any in-flight resolve from before the reset
 * does NOT commit its result to `cachedProvider` — callers that hit the
 * cache after the reset see a fresh resolve.
 */
export function resetProvider(): void {
  generation++;
  cachedProvider = null;
  inFlight = null;
}

/**
 * Switch the active provider in-process: set `AGENT_PROVIDER`, drop the
 * cached instance, and re-resolve. Returns the freshly-instantiated provider
 * (or `null` if `loadEnvConfig` rejects the value or the factory fails).
 *
 * Mutates `process.env.AGENT_PROVIDER` so subsequent `resolveProvider()`
 * calls (anywhere in the process) honour the choice. There is no rollback —
 * callers that need the previous selection should snapshot it first.
 */
export async function switchProvider(
  name: "openrouter" | "vexcloud",
): Promise<InferenceProvider | null> {
  process.env.AGENT_PROVIDER = name;
  resetProvider();
  return resolveProvider();
}
