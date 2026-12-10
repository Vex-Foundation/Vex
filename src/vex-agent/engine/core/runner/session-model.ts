/**
 * The session's model (F06): which catalogue model a session turn runs on.
 *
 * Every agent-mode entry point (the interactive turn, the wake continuation,
 * the gated resume, the mission-session drafting turn) loads its config here
 * instead of calling `provider.loadConfig()` bare, so the operator's pick
 * reaches the turns nobody typed.
 *
 * The model is the turn's own pick (`override`, an interactive chat turn),
 * else the session's persisted pick (`sessions.model_*`, migration 182), else
 * the default (`AGENT_MODEL`). Two ways a pick can fail to apply, kept apart
 * on purpose (owner decision, 2026-10-23):
 *
 *  - BACKEND CHANGED. The pick was made under the other inference backend
 *    (bring-your-own-key OpenRouter vs Vex Inference). Switching backend is a
 *    global act that should not break every older session, so the turn runs
 *    on the default model and a `session_model_fallback` notice says so on
 *    the session's turn. Never silent.
 *    On the user's own (OpenAI-compatible) key the same holds when the
 *    default key moved to another provider: a persisted pick its preset does
 *    not know (window and tools, the rule the pick check applies) runs the
 *    default with the notice, so an id is never sent to a provider that may
 *    not list it.
 *  - DELISTED. The active backend's own catalogue no longer lists the pick.
 *    The turn fails with {@link SessionModelUnavailableError} naming the
 *    model, exactly as a delisted `AGENT_MODEL` stops today (`loadConfig`
 *    answers `null`). It never runs on another model behind the operator's
 *    back.
 *
 * A CHOSEN SOURCE (VEX Cloud's per-chat key). A pick may also name what it
 * runs on: one of the user's saved own keys by its id, or Vex Inference
 * (`inference/chosen-source.ts`). A source that is what the account runs now
 * is the default. Any other source runs the turn on ITS provider, which
 * {@link loadSessionInference} hands back with the config, so the caller
 * runs the turn there. A source that cannot run the pick (the key was
 * removed or is no longer verified, Vex Inference has no sign-in, or the
 * source no longer lists the model) follows the key-moved rule: a turn's own
 * pick is refused before anything is written
 * ({@link SessionModelUnavailableError}, `source_unavailable`), a saved pick
 * runs the default with a `session_model_fallback` notice naming the source
 * and why.
 *
 * THE SUMMARIZER CLAMP. Compaction and the memory judge run on the default
 * model, not the session's. A session on a larger window than the default
 * would hand the summarizer a prefix it cannot read, so the session's limit
 * is capped at the default model's window.
 */

import type { InferenceConfig, InferenceProvider } from "@vex-agent/inference/types.js";
import type { ProviderType } from "@vex-agent/inference/config.js";
import type { ChosenSource, ChosenSourceResolution } from "@vex-agent/inference/chosen-source.js";
import * as sessionModelRepo from "@vex-agent/db/repos/session-model.js";
import {
  emitSessionModelFallbackNotice,
  type StaleSourceReason,
} from "@vex-agent/inference/inference-notice-bus.js";
import logger from "@utils/logger.js";

/**
 * All this module needs of a provider: which backend it is, its configs, and
 * (the user's own OpenAI-compatible key) what it knows of a model.
 */
export type SessionModelProvider = Pick<InferenceProvider, "id" | "loadConfig"> &
  Partial<Pick<InferenceProvider, "describeModel">>;

/**
 * A model pick: the backend it was made under, the catalogue id and,
 * optionally, the source it runs on (absent: the default).
 */
export interface SessionModelChoice {
  readonly provider: ProviderType;
  readonly modelId: string;
  readonly source?: ChosenSource;
}

export type SessionModelUnavailableReason =
  /** The active backend's catalogue no longer lists the model. */
  | "delisted"
  /** A turn's own pick names a backend that is not the active one. */
  | "backend_changed"
  /** A turn's own pick names a source (a key, Vex Inference) that cannot run it now. */
  | "source_unavailable";

/**
 * The session's model cannot run. Carries the model id, the backend and,
 * for a chosen source, its name and a reason code only, never provider
 * text, so a caller can name the model and the key to the operator.
 */
export class SessionModelUnavailableError extends Error {
  readonly code = "session_model_unavailable" as const;

  constructor(
    readonly modelId: string,
    readonly provider: string,
    readonly reason: SessionModelUnavailableReason,
    /** Why the chosen source cannot run it (`source_unavailable` only). */
    readonly sourceReason: StaleSourceReason | null = null,
    /** "Your Groq key", "Vex Inference"; `null` when the key is gone. */
    readonly sourceName: string | null = null,
  ) {
    super(
      reason === "delisted"
        ? `The session's model ${modelId} is no longer offered by ${provider}.`
        : reason === "backend_changed"
          ? `The session's model ${modelId} was picked for another inference backend than ${provider}.`
          : `The session's model ${modelId} cannot run on its chosen source now (${sourceReason ?? "unavailable"}).`,
    );
    this.name = "SessionModelUnavailableError";
  }
}

/** Builds the provider a chosen source runs on (`registry.resolveSourceProvider`). */
export type SessionSourceResolver<P> = (
  source: ChosenSource,
  activeProviderId: string,
  modelId: string,
) => Promise<ChosenSourceResolution<P>>;

export interface LoadSessionInferenceConfigDeps<P extends SessionModelProvider = SessionModelProvider> {
  /** The pick reader; defaults to the engine repo. The host passes its own. */
  readonly readPick?: (sessionId: string) => Promise<SessionModelChoice | null>;
  /**
   * A READ of the session's config, not a turn (the context gauge): no
   * fallback notice, because no turn ran on the default.
   */
  readonly quiet?: boolean;
  /** The chosen-source builder; defaults to the registry's cached one. */
  readonly resolveSource?: SessionSourceResolver<P>;
}

/** What a session turn runs on: the provider (the default's, or a chosen source's) and its config. */
export interface SessionInference<P extends SessionModelProvider = InferenceProvider> {
  readonly provider: P;
  readonly config: InferenceConfig;
}

async function defaultResolveSource(
  source: ChosenSource,
  activeProviderId: string,
  modelId: string,
): Promise<ChosenSourceResolution<InferenceProvider>> {
  const { resolveSourceProvider } = await import("@vex-agent/inference/registry.js");
  return resolveSourceProvider(source, activeProviderId, modelId);
}

/**
 * Best-effort read of the persisted pick: a preference read must never fail
 * the turn. On a failed read the turn runs on the default, as before this
 * column existed.
 */
async function readPersistedPick<P extends SessionModelProvider>(
  sessionId: string,
  deps: LoadSessionInferenceConfigDeps<P>,
): Promise<SessionModelChoice | null> {
  try {
    const pick = await (deps.readPick ?? sessionModelRepo.getSessionModel)(sessionId);
    if (pick === null) return null;
    return {
      provider: pick.provider,
      modelId: pick.modelId,
      ...(pick.source !== undefined && { source: pick.source }),
    };
  } catch (cause) {
    logger.warn("engine.session_model.read_failed", {
      sessionId,
      error: cause instanceof Error ? cause.message : String(cause),
    });
    return null;
  }
}

/** The default model's config, or the engine's long-standing refusal. */
async function loadDefaultConfig(provider: SessionModelProvider): Promise<InferenceConfig> {
  const config = await provider.loadConfig();
  if (!config) throw new Error("No inference config available");
  return config;
}

/** The engine ids of the user's own-key providers: OpenAI-compatible and the direct adapters. */
const OWN_PROVIDER_IDS: ReadonlySet<string> = new Set(["openai-compatible", "anthropic", "gemini"]);

/**
 * Whether the user's own provider may run `modelId` for a session: its
 * default always; any other model only when the active provider knows its
 * window and that it calls tools. Another backend answers `true`: its
 * catalogue is asked by `loadConfig`.
 */
async function ownProviderRuns(provider: SessionModelProvider, modelId: string): Promise<boolean> {
  if (!OWN_PROVIDER_IDS.has(provider.id)) return true;
  if (modelId === (await loadDefaultConfig(provider)).model) return true;
  const info = await provider.describeModel?.(modelId);
  return info != null && info.contextWindow !== null && info.supportsTools === true;
}

/**
 * The config a session turn runs with, on the default's provider or on the
 * session's chosen source. `override` is the turn's own pick (an interactive
 * chat turn); without one the session's persisted pick applies. Throws
 * {@link SessionModelUnavailableError} for a pick the active backend no
 * longer lists, and for a turn's own pick its chosen source cannot run;
 * falls back to the default (with a notice) for a persisted pick made under
 * the other backend or on a source that cannot run it now.
 */
export async function loadSessionInference(
  provider: InferenceProvider,
  sessionId: string,
  override?: SessionModelChoice,
  deps: LoadSessionInferenceConfigDeps<InferenceProvider> = {},
): Promise<SessionInference> {
  return resolveSessionInference(provider, sessionId, override, deps, deps.resolveSource ?? defaultResolveSource);
}

/** {@link loadSessionInference}'s config alone, for a reader that only needs the window or the model. */
export async function loadSessionInferenceConfig(
  provider: SessionModelProvider,
  sessionId: string,
  override?: SessionModelChoice,
  deps: LoadSessionInferenceConfigDeps = {},
): Promise<InferenceConfig> {
  const resolved = await resolveSessionInference(
    provider,
    sessionId,
    override,
    deps,
    deps.resolveSource ?? defaultResolveSource,
  );
  return resolved.config;
}

async function resolveSessionInference<P extends SessionModelProvider>(
  provider: P,
  sessionId: string,
  override: SessionModelChoice | undefined,
  deps: LoadSessionInferenceConfigDeps<P>,
  resolveSource: SessionSourceResolver<P>,
): Promise<SessionInference<P>> {
  const pick = override ?? (await readPersistedPick(sessionId, deps));
  if (pick !== null && pick.source !== undefined) {
    const fresh = override !== undefined;
    const resolved = await resolveSource(pick.source, provider.id, pick.modelId);
    if (resolved.kind === "chosen") {
      return runOnChosenSource(provider, sessionId, pick, pick.source, resolved, fresh, deps);
    }
    if (resolved.kind === "stale") {
      return onStaleSource(provider, sessionId, pick, pick.source, resolved.reason, resolved.name, fresh, deps);
    }
    // The source is what the account runs now: a pick on the default.
  }
  return { provider, config: await loadOnDefault(provider, sessionId, override, pick, deps) };
}

/**
 * The chosen source runs the pick when it lists the model (on an own
 * OpenAI-compatible key: its own model, or one the table knows the window
 * and tools of, the rule the pick check applies); else the pick is stale.
 */
async function runOnChosenSource<P extends SessionModelProvider>(
  provider: P,
  sessionId: string,
  pick: SessionModelChoice,
  source: ChosenSource,
  resolved: { readonly provider: P; readonly name: string },
  fresh: boolean,
  deps: LoadSessionInferenceConfigDeps<P>,
): Promise<SessionInference<P>> {
  const chosen = resolved.provider;
  const runs = pick.provider === chosen.id && (await ownProviderRuns(chosen, pick.modelId));
  const config = runs ? await chosen.loadConfig({ model: pick.modelId }) : null;
  if (config === null) {
    return onStaleSource(provider, sessionId, pick, source, "model_unavailable", resolved.name, fresh, deps);
  }
  return { provider: chosen, config: await clampToSummarizerWindow(provider, sessionId, config) };
}

/**
 * A source that cannot run the pick: a turn's own pick is refused (main
 * checked it a moment ago, so this is a race); a saved pick runs the default
 * and says so on the turn.
 */
async function onStaleSource<P extends SessionModelProvider>(
  provider: P,
  sessionId: string,
  pick: SessionModelChoice,
  source: ChosenSource,
  reason: StaleSourceReason,
  name: string | null,
  fresh: boolean,
  deps: LoadSessionInferenceConfigDeps<P>,
): Promise<SessionInference<P>> {
  if (fresh) {
    throw new SessionModelUnavailableError(pick.modelId, pick.provider, "source_unavailable", reason, name);
  }
  const fallback = await loadDefaultConfig(provider);
  if (deps.quiet !== true) {
    logger.info("engine.session_model.source_fallback", {
      sessionId,
      sourceKind: source.kind,
      ...(source.kind === "key" && { keyId: source.keyId }),
      reason,
      pickedModel: pick.modelId,
      activeProvider: provider.id,
      model: fallback.model,
    });
    emitSessionModelFallbackNotice({
      sessionId,
      provider: provider.id,
      model: fallback.model,
      pickedProvider: pick.provider,
      pickedModel: pick.modelId,
      pickedSource: { kind: source.kind, name, reason },
    });
  }
  return { provider, config: fallback };
}

/** A pick on the default (or none): the rules this module had before sources. */
async function loadOnDefault<P extends SessionModelProvider>(
  provider: P,
  sessionId: string,
  override: SessionModelChoice | undefined,
  pick: SessionModelChoice | null,
  deps: LoadSessionInferenceConfigDeps<P>,
): Promise<InferenceConfig> {
  if (override !== undefined && override.provider !== provider.id) {
    // The host validated the pick against the active backend's catalogue, so
    // this is a backend switch racing the submit. Refuse before anything is
    // written: running the operator's fresh pick on another model would be
    // exactly the silent substitution this module exists to prevent.
    throw new SessionModelUnavailableError(override.modelId, provider.id, "backend_changed");
  }

  if (pick === null) return loadDefaultConfig(provider);

  // On the user's own key, a pick the active preset cannot run means the
  // default key moved to another provider since the pick was made.
  const keyMoved = pick.provider === provider.id && !(await ownProviderRuns(provider, pick.modelId));
  if (keyMoved && override !== undefined) {
    // The host checked this pick a moment ago: refuse it, never substitute.
    throw new SessionModelUnavailableError(pick.modelId, provider.id, "backend_changed");
  }

  if (pick.provider !== provider.id || keyMoved) {
    const fallback = await loadDefaultConfig(provider);
    if (deps.quiet === true) return fallback;
    logger.info("engine.session_model.backend_fallback", {
      sessionId,
      pickedProvider: pick.provider,
      pickedModel: pick.modelId,
      activeProvider: provider.id,
      model: fallback.model,
    });
    emitSessionModelFallbackNotice({
      sessionId,
      provider: provider.id,
      model: fallback.model,
      pickedProvider: pick.provider,
      pickedModel: pick.modelId,
    });
    return fallback;
  }

  const picked = await provider.loadConfig({ model: pick.modelId });
  if (!picked) {
    logger.warn("engine.session_model.unavailable", {
      sessionId,
      provider: provider.id,
      model: pick.modelId,
    });
    throw new SessionModelUnavailableError(pick.modelId, provider.id, "delisted");
  }
  return clampToSummarizerWindow(provider, sessionId, picked);
}

/**
 * Cap a session model's window at the default (summarizer) model's, so every
 * compaction corpus fits the model that reads it. A failed default load
 * leaves the session's limit as loaded and logs it; the configured
 * `AGENT_CONTEXT_LIMIT` ceiling already applies to both.
 */
export async function clampToSummarizerWindow(
  provider: SessionModelProvider,
  sessionId: string,
  config: InferenceConfig,
): Promise<InferenceConfig> {
  let summarizer: InferenceConfig | null = null;
  try {
    summarizer = await provider.loadConfig();
  } catch (cause) {
    logger.warn("engine.session_model.summarizer_config_failed", {
      sessionId,
      error: cause instanceof Error ? cause.message : String(cause),
    });
  }
  if (summarizer === null) {
    logger.warn("engine.session_model.summarizer_config_unavailable", {
      sessionId,
      model: config.model,
    });
    return config;
  }
  if (summarizer.model === config.model) return config;
  if (config.contextLimit <= summarizer.contextLimit) return config;
  logger.info("engine.session_model.context_clamped", {
    sessionId,
    model: config.model,
    modelContextLimit: config.contextLimit,
    summarizerModel: summarizer.model,
    contextLimit: summarizer.contextLimit,
  });
  return { ...config, contextLimit: summarizer.contextLimit };
}
