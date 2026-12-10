/**
 * OpenRouter inference provider — SDK-based with streaming + tool calling.
 *
 * Uses @openrouter/sdk for all communication. SDK handles:
 * - Retry with backoff (429, 5xx)
 * - Timeout management
 * - Auth header injection
 * - Zod-validated response parsing
 *
 * Streaming: SDK returns EventStream<ChatStreamChunk> which
 * we consume and yield as provider-agnostic StreamChunk instances.
 *
 * Tool calling: both streaming (delta accumulation) and non-streaming paths.
 *
 * Message mapping, response parsing, and streaming accumulation in openrouter-mappers.ts.
 *
 * @see https://openrouter.ai/docs/quickstart
 */

import type { OpenRouter } from "@openrouter/sdk";
import { MetadataLevel } from "@openrouter/sdk/models/metadatalevel.js";
import type { ChatRequest } from "@openrouter/sdk/models/chatrequest.js";
import type { ChatResult } from "@openrouter/sdk/models/chatresult.js";
import type { ChatStreamChunk } from "@openrouter/sdk/models/chatstreamchunk.js";
import type { EventStream } from "@openrouter/sdk/lib/event-streams.js";
import type { RetryConfig } from "@openrouter/sdk/lib/retries.js";
import type {
  SendChatCompletionRequestRequest,
  SendChatCompletionRequestResponse,
} from "@openrouter/sdk/models/operations/sendchatcompletionrequest.js";

import type {
  InferenceProvider,
  InferenceConfig,
  InferenceRequestContext,
  InferenceResponse,
  InferenceUsage,
  ModelInfo,
  RequestBodyMeasureArgs,
  SessionRoutingHook,
  StreamChunk,
  ProviderBalance,
  ProviderMessage,
  ToolDefinition,
  RequestCost,
} from "./types.js";

import { loadEnvConfig, type EnvConfig, type ProviderType } from "./config.js";
import type { AgentStreamBounds } from "../../lib/agent-config.js";
import {
  OPENROUTER_SDK_TIMEOUT_MS,
  OPENROUTER_LOW_BALANCE_USD,
  MODEL_CONFIG_CACHE_TTL_MS,
  MODEL_CONFIG_STALE_RETRY_MS,
  MODEL_CONFIG_CACHE_MAX_ENTRIES,
} from "./config.js";
import { createInferenceClient, resolveInferenceConnection } from "./openrouter/client-factory.js";
import { emitMaxTokensClampNotice, noteVexInferenceTurn } from "./inference-notice-bus.js";

import logger from "@utils/logger.js";
import { normalizeOpenRouterError, type OpenRouterBackendName } from "./openrouter/errors.js";
import { isInferenceTimeout } from "./attempt-timing.js";
import { nameAsInferenceTimeout } from "./inference-timeout.js";
import { extractUsage, parseNonStreamingResponse } from "./openrouter/mappers.js";
import { buildOpenRouterParams } from "./openrouter/params.js";
import { REASONING_REPLAY_ENABLED, shouldReplayReasoning } from "./openrouter/reasoning-replay.js";
import { computeRequestCost } from "./openrouter/cost.js";
import { consumeOpenRouterStream } from "./openrouter/stream.js";
import { measureOpenRouterRequestBodyBytes } from "./openrouter/request-bytes.js";
import { requireNonEmptyOpenRouterStream } from "./openrouter/non-empty-stream.js";
import { withRoundSignal, type RoundObservers } from "./openrouter/round-fetch.js";
import type { MaxTokensClamp } from "./openrouter/max-tokens-clamp.js";
import { asChatResult, asEventStream } from "./openrouter/chat-send.js";
import {
  fetchModelInferenceConfig,
  fetchModelInfo,
  type ModelConfigFetchResult,
} from "./openrouter/model-catalog.js";
import { observeRoutingMetadata } from "./openrouter/routing-metadata.js";
import { composeRequestDeadline } from "./openrouter/request-deadline.js";
import {
  sendWithEndpointFailover,
  sessionRoutingFromFailoverDeps,
  type EndpointFailoverDeps,
} from "./openrouter/endpoint-failover.js";
import { loadEndpointCandidates } from "./openrouter/endpoint-failover/endpoint-candidates.js";

/**
 * Opt-in level for `openrouter_metadata` on the response. The SDK's own
 * `MetadataLevel` constant rather than a bare "enabled" string, so a rename in
 * the SDK is a compile error instead of a silently-ignored envelope field.
 */
const ROUTING_METADATA_ENABLED = MetadataLevel.Enabled;

/** Per-send override: the SDK does not retry; `roundFetch` does, abortably. */
const SDK_RETRY_OFF: RetryConfig = { strategy: "none" };

/** One model's cached config and its fetch bookkeeping (F4 semantics, per model). */
interface ModelConfigCacheEntry {
  /** Last SUCCESSFUL config — canonical, never handed out by reference. */
  config: InferenceConfig | null;
  cachedAt: number;
  staleServeUntil: number;
  inFlight: Promise<InferenceConfig | null> | null;
}

/** Which model `loadConfig` resolves; absent means `AGENT_MODEL`. */
interface LoadConfigOptions {
  readonly model?: string;
}

// ── Provider ─────────────────────────────────────────────────────

export class OpenRouterProvider implements InferenceProvider {
  /** `openrouter` (bring your own key) or `vexcloud`; also stamped on every config. */
  readonly id: ProviderType;
  readonly displayName: OpenRouterBackendName;

  private readonly model: string;
  private readonly contextLimit: number;
  private readonly temperature: number | undefined;
  private readonly maxOutputTokens: number;
  /** Kairos stream bounds (Phase 2B), stamped onto every loaded config. */
  private readonly streamBounds: AgentStreamBounds;
  /** Pinned endpoint tag from `OPENROUTER_ENDPOINT_TAG`; undefined ⇒ Auto. */
  private readonly endpointTag: string | undefined;
  private readonly client: OpenRouter;

  /**
   * Session routing over the endpoint failover: where a session currently
   * runs, after a capacity switch. Built from `failoverDeps()`, read per call,
   * so Vex Cloud (routing disabled) passes every config through unchanged.
   */
  readonly sessionRouting: SessionRoutingHook = sessionRoutingFromFailoverDeps(() =>
    this.failoverDeps(),
  );

  // ── loadConfig cache (F4, keyed by model for F06) ───────────────
  // `loadConfig()` is called once per turn but `/models` pricing is stable.
  // We memoize the last SUCCESSFUL config per model and reuse it for the TTL,
  // dedup concurrent fetches, and serve the last-good config on a transient
  // metadata failure (throttled). Each entry's `config` is the single
  // canonical reference for its model — every return path hands out a fresh
  // shallow copy so callers can never mutate the cache.
  private readonly configCache = new Map<string, ModelConfigCacheEntry>();

  /**
   * MODE-AWARE CONSTRUCTION. Every site that builds a provider (the registry,
   * the memory judge, entity extraction, the compaction chunker and branch
   * calls, the regime worker) calls this constructor, so the backend choice is
   * made here once: `AGENT_PROVIDER=vexcloud` builds the Vex Cloud client with
   * the session bearer, anything else the bring-your-own-key client. Throws
   * by name when the selected backend's credential or `AGENT_MODEL` is absent;
   * background callers ask `isInferenceConfigured()` first.
   *
   * `env` is the key failover's seam (`key-failover.ts`): a backup key, or Vex
   * Inference behind the user's keys, is the same class built from its own
   * settings instead of the environment's default selection.
   */
  constructor(env: EnvConfig = loadEnvConfig()) {

    // Throws by name when the selected backend's credential is absent.
    const connection = resolveInferenceConnection(env);
    if (!env.agentModel) {
      throw new Error("AGENT_MODEL is required for OpenRouter provider");
    }

    this.id = connection.mode;
    this.displayName = connection.mode === "vexcloud" ? "Vex Inference" : "OpenRouter";
    this.model = env.agentModel;
    this.contextLimit = env.contextLimit;
    // Vex Cloud routes upstream itself: an OpenRouter endpoint pin is an
    // OpenRouter lever and is IGNORED there, never forwarded.
    this.endpointTag =
      connection.mode === "vexcloud" ? undefined : env.openrouterEndpointTag ?? undefined;
    this.temperature = env.temperature ?? undefined;
    this.maxOutputTokens = env.maxOutputTokens;
    this.streamBounds = env.streamBounds;
    // Explicit `serverURL` and bearer per mode, never the SDK's env fallback.
    this.client = createInferenceClient(connection);
  }

  // ── send options (cancellation + deadline) ──────────────────────
  //
  // Every `chat.send` goes through here so no path can accidentally trade the
  // request ceiling for cancellation. The SDK arms its configured `timeoutMs`
  // ONLY when the send passes no signal, so handing it a raw caller signal
  // DISABLES the deadline outright — see `openrouter/request-deadline.ts` for
  // the SDK line numbers. Composing keeps both; no caller signal still means no
  // options object, leaving the SDK's own timeout in charge exactly as before.
  //
  // A signal-carrying send also switches the SDK's own 5xx retry off: its
  // sleep ignores the signal and could outlive the inference round. The same
  // policy runs instead inside `roundFetch`, whose waits the signal cancels.
  private sendOptions(
    signal: AbortSignal | undefined,
  ): { signal: AbortSignal; retries: RetryConfig } | undefined {
    const bounded = composeRequestDeadline(signal, OPENROUTER_SDK_TIMEOUT_MS);
    return bounded ? { signal: bounded, retries: SDK_RETRY_OFF } : undefined;
  }

  /**
   * Every `chat.send` goes through here. The CALLER's signal (not the composed
   * copy the SDK sees) is put in scope for `roundFetch`: it is held by the
   * caller for the life of the request, so the body teardown it drives
   * survives a GC (see `openrouter/round-fetch.ts`).
   */
  private sendChat(
    request: SendChatCompletionRequestRequest,
    signal: AbortSignal | undefined,
    context?: InferenceRequestContext,
  ): Promise<SendChatCompletionRequestResponse> {
    // Where a later Vex Inference balance notice is shown: the last session that ran inference here.
    if (this.id === "vexcloud") noteVexInferenceTurn(context?.sessionId ?? null, context?.missionRunId ?? null);
    const observers: RoundObservers = {
      // Each 5xx `roundFetch` retries counts as a capacity retry of this
      // attempt, exactly like one the endpoint failover absorbs.
      onServerRetry: context?.onCapacityFailure,
      // D16: Vex Cloud lowered `max_tokens` (balance or model limit). Read
      // from the response head on JSON and SSE alike, never silent.
      onMaxTokensClamp: (clamp: MaxTokensClamp) => {
        emitMaxTokensClampNotice({
          provider: this.id,
          // The model this request ran on: a session may run a model other
          // than `AGENT_MODEL` (F06), and the request carries its own.
          model: request.chatRequest.model ?? this.model,
          sessionId: context?.sessionId ?? null,
          missionRunId: context?.missionRunId ?? null,
          clamp,
        });
      },
    };
    return withRoundSignal(
      signal,
      () => this.client.chat.send(request, this.sendOptions(signal)),
      observers,
    );
  }

  // ── endpoint failover (capacity retry + one sticky switch) ──────
  //
  // Every conversational send goes through `sendWithEndpointFailover`, at the
  // SAME seam as `sendOptions` — so one implementation covers the streaming
  // path, the buffered path, and the stream→buffered fallback, and none of
  // them can drift. The policy itself lives in `openrouter/endpoint-failover.ts`;
  // this only supplies the provider's reach into the world.
  //
  // Candidate endpoints come from the injected list when the app's catalogue
  // supplied one, and otherwise from this client's own read of the same
  // `endpoints.list` route (the app's catalogue module lives in the Electron
  // main process and may not be imported here).
  //
  // PUBLIC because it is the only real producer of `loadCandidates` in the
  // tree, and background callers need it too: a compaction branch resolving the
  // session's switched endpoint (owner decision 4) must re-resolve that
  // endpoint's price and context window, which is impossible without a
  // candidate list. Reachable structurally through
  // `endpointFailoverDepsFrom` — callers that hold the loose `JudgeProvider`
  // shape rather than this class still find it. Named on the interface it
  // serves, not on the class internals, so exposing it adds no new coupling.
  failoverDeps(): EndpointFailoverDeps {
    if (this.id === "vexcloud") {
      // Vex Cloud owns upstream routing: no OpenRouter endpoint list to switch
      // to, and a sticky switch recorded under bring-your-own-key is not
      // re-applied (it would send an OpenRouter `provider.order`). Capacity
      // failures still get the bounded retry.
      return { loadCandidates: async () => [], endpointRouting: "disabled" };
    }
    return {
      // The request's model, not `AGENT_MODEL`: a session on another model
      // (F06) switches among THAT model's endpoints.
      loadCandidates: (model) => loadEndpointCandidates(this.client, model),
    };
  }

  // ── loadConfig (cached, per model) ──────────────────────────────
  //
  // F4: the raw `/models` fetch lives in `_fetchConfig()`; this wrapper
  // memoizes the result so the per-turn call sites do not each hit the
  // network. F06 keys the cache by model id (`options.model`, default
  // `AGENT_MODEL`) so a session on another catalogue model gets that model's
  // own window, prices and reasoning support. Semantics, per model entry:
  //   - fresh hit (within TTL) → cached config (copied);
  //   - concurrent calls → share one in-flight fetch, each gets its own copy;
  //   - transient metadata failure WITH a last-good → serve stale (copied),
  //     throttled so we re-attempt `/models` at most every STALE_RETRY window;
  //   - `model_not_found` (catalog responded, model absent) → null even if a
  //     last-good exists, so a delisted/misconfigured model stays loud;
  //   - first-fetch failure (no last-good) → null, re-attempted next turn.
  // The cached object is canonical and never handed out by reference — every
  // return is a fresh shallow copy.

  async loadConfig(options?: LoadConfigOptions): Promise<InferenceConfig | null> {
    const model = options?.model ?? this.model;
    const entry = this.cacheEntryFor(model);
    const now = Date.now();

    // 1. Fresh cache hit.
    if (entry.config && now - entry.cachedAt < MODEL_CONFIG_CACHE_TTL_MS) {
      return { ...entry.config };
    }
    // 2. Concurrent dedup — await the canonical fetch, copy per caller.
    if (entry.inFlight) {
      const c = await entry.inFlight;
      return c ? { ...c } : null;
    }
    // 3. Throttled stale-serve: a recent metadata failure left a last-good
    //    config and we're inside the retry window — serve stale without a
    //    network call.
    if (entry.config && now < entry.staleServeUntil) {
      return { ...entry.config };
    }

    // 4. Fetch. The stored promise resolves to the CANONICAL reference (or
    //    null) — never a copy — so all awaiters clone independently.
    entry.inFlight = this._fetchConfig(model)
      .then((result) => {
        if (result.kind === "success") {
          entry.config = result.config;
          entry.cachedAt = Date.now();
          entry.staleServeUntil = 0;
          return entry.config;
        }
        if (result.kind === "metadata_unavailable" && entry.config) {
          // Transient `/models` failure but we have a last-good — serve it and
          // throttle the next refetch attempt so we don't block every turn.
          entry.staleServeUntil = Date.now() + MODEL_CONFIG_STALE_RETRY_MS;
          logger.warn("inference.openrouter.config_stale_served", {
            model,
            cachedAt: new Date(entry.cachedAt).toISOString(),
          });
          return entry.config;
        }
        // `model_not_found` (surface delisting/misconfig), or metadata failure
        // with no last-good to fall back on.
        return null;
      })
      .finally(() => {
        entry.inFlight = null;
      });

    // 5. Starter clones the canonical result too.
    const c = await entry.inFlight;
    return c ? { ...c } : null;
  }

  /**
   * The cache entry for one model, created on first use. Past the cap the
   * oldest-inserted entry goes first, skipping `AGENT_MODEL` (every background
   * caller reads it) and any entry with a fetch in flight (its awaiters hold
   * the entry, and dropping it would let a second fetch start beside it).
   */
  private cacheEntryFor(model: string): ModelConfigCacheEntry {
    const existing = this.configCache.get(model);
    if (existing !== undefined) return existing;

    const created: ModelConfigCacheEntry = {
      config: null,
      cachedAt: 0,
      staleServeUntil: 0,
      inFlight: null,
    };
    this.configCache.set(model, created);
    for (const [key, entry] of this.configCache) {
      if (this.configCache.size <= MODEL_CONFIG_CACHE_MAX_ENTRIES) break;
      if (key === this.model || key === model || entry.inFlight !== null) continue;
      this.configCache.delete(key);
    }
    return created;
  }

  // ── _fetchConfig (uncached `/models` read) ──────────────────────
  //
  // Delegates to `fetchModelInferenceConfig`, which owns the catalog read,
  // pricing parse and outcome classification. This wrapper exists only to
  // supply the provider's own identity/limits.

  private async _fetchConfig(model: string): Promise<ModelConfigFetchResult> {
    return fetchModelInferenceConfig(this.client, {
      providerId: this.id,
      model,
      contextLimit: this.contextLimit,
      temperature: this.temperature,
      maxOutputTokens: this.maxOutputTokens,
      streamBounds: this.streamBounds,
      // The pin was verified for `AGENT_MODEL` alone (the wizard's endpoint
      // step), and with `allowFallbacks: false` the same tag on another model
      // can leave no eligible endpoint. Another model runs on the backend's
      // own routing. (Already `undefined` on Vex Cloud.)
      endpointTag: model === this.model ? this.endpointTag : undefined,
      // Vex Cloud publishes `reasoning.mandatory: true` and a per-model
      // `default_effort`, and always receives an effort (D10) — for every
      // model, so each entry carries its own `reasoningEffortDefault`.
      alwaysSendEffort: this.id === "vexcloud",
    });
  }

  // ── describeModel (uncached catalogue read) ─────────────────────
  //
  // The provider-neutral model read: the same `/models` row `loadConfig`
  // reads, reported as the catalogue states it. No operator clamp, no price
  // fallback to zero, no cache: callers ask rarely (setup, Settings, a model
  // switch), and an answer that is an hour stale would be worse than one
  // more catalogue request.

  async describeModel(model: string): Promise<ModelInfo | null> {
    return fetchModelInfo(this.client, model);
  }

  // ── request size and reasoning replay (asked by the engine) ─────

  /** The OpenRouter wire body's exact size (`openrouter/request-bytes.ts`). */
  measureRequestBodyBytes(args: RequestBodyMeasureArgs): number | null {
    return measureOpenRouterRequestBodyBytes(args);
  }

  /** The R-7 family gate with the shipped switch (`openrouter/reasoning-replay.ts`). */
  replaysReasoningFor(model: string): boolean {
    return shouldReplayReasoning(model, REASONING_REPLAY_ENABLED);
  }

  // ── chatCompletion (non-streaming, with tools) ──────────────────

  async chatCompletion(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    context?: InferenceRequestContext,
    signal?: AbortSignal,
  ): Promise<InferenceResponse> {
    // The params are rebuilt PER ATTEMPT from the config the failover hands
    // back: a switched attempt carries a different `provider.order`, so reusing
    // a request built before the switch would send it straight back to the
    // endpoint that just ran out of capacity.
    const response = await sendWithEndpointFailover(
      async (attemptConfig) => {
        const params = buildOpenRouterParams(
          messages,
          tools,
          attemptConfig,
          false,
          undefined,
          context,
        );
        try {
          // SDK 1.1.13 no longer narrows the return type per `stream` literal —
          // `asChatResult` re-establishes it with a runtime guard (see chat-send.ts).
          return asChatResult(
            await this.sendChat(
              {
                // Request-ENVELOPE field, a sibling of `chatRequest` — NOT part of
                // `ChatRequest`, so it deliberately does not live in
                // `buildOpenRouterParams` (verified against the installed SDK:
                // esm/models/operations/sendchatcompletionrequest.d.ts). One of the
                // exactly TWO conversational sends that opt in; see routing-metadata.ts.
                xOpenRouterMetadata: ROUTING_METADATA_ENABLED,
                chatRequest: { ...params, stream: false },
              },
              signal,
              context,
            ),
            "chat completion",
          );
        } catch (err) {
          // Normalized INSIDE the attempt: the failover classifier reads the
          // lean own-properties this attaches (`statusCode`, `limitSource`, …),
          // and a raw SDK error would carry none of them.
          throw normalizeOpenRouterError(err, "chat completion", this.displayName);
        }
      },
      config,
      context,
      this.failoverDeps(),
      // The caller's Stop reaches the capacity backoff too: sitting out an
      // honoured `Retry-After` is a wait like any other.
      signal,
    );

    const routing = response.openrouterMetadata
      ? observeRoutingMetadata(response.openrouterMetadata, "chat completion")
      : null;

    return {
      ...parseNonStreamingResponse(response, shouldReplayReasoning(config.model, REASONING_REPLAY_ENABLED)),
      servingProvider: routing?.provider ?? null,
    };
  }

  // ── chatCompletionSimple (no tools) ─────────────────────────────

  async chatCompletionSimple(
    messages: ProviderMessage[],
    config: InferenceConfig,
    responseFormat?: ChatRequest["responseFormat"],
    signal?: AbortSignal,
  ): Promise<{ content: string; usage: InferenceUsage }> {
    // `provider.requireParameters` composition now lives in
    // `buildOpenRouterParams` (via `buildProviderPreferences`) so tool-bearing
    // and format-bearing requests are treated identically from one place.
    //
    // No request context: this path serves BACKGROUND work (memory judge,
    // entity extraction, regime worker, compaction chunker) which shares no
    // prefix with the conversation and stays deliberately ungrouped for sticky
    // routing — see `InferenceRequestContext`.
    //
    // No `xOpenRouterMetadata` either: routing provenance is a CONVERSATIONAL
    // concern (see routing-metadata.ts), so this envelope stays byte-identical
    // to what background callers already send. `signal` is the caller's
    // per-call deadline — every background caller now passes one, and it is
    // strictly tighter than the client ceiling `sendOptions` composes in, so
    // the caller's own timeout is what actually fires.
    //
    // Failover: this path carries NO request context, so it gets the bounded
    // capacity RETRY and no endpoint switch — there is no session to make a
    // switch sticky to and no session row to attribute one to. A background
    // caller that wants the session's switched endpoint passes its config
    // through `resolveSessionInferenceConfig` first (owner decision 4; that is
    // the seam compaction uses).
    const response: ChatResult = await sendWithEndpointFailover(
      async (attemptConfig) => {
        const params = buildOpenRouterParams(
          messages,
          [],
          attemptConfig,
          false,
          responseFormat,
        );
        try {
          return asChatResult(
            await this.sendChat(
              { chatRequest: { ...params, stream: false } },
              signal,
            ),
            "simple chat completion",
          );
        } catch (err) {
          throw normalizeOpenRouterError(err, "simple chat completion", this.displayName);
        }
      },
      config,
      undefined,
      this.failoverDeps(),
      signal,
    );

    const msg = response.choices?.[0]?.message;
    const content = typeof msg?.content === "string" ? msg.content : "";

    return {
      content,
      usage: extractUsage(response.usage),
    };
  }

  // ── chatCompletionStream (streaming with tools) ─────────────────

  async *chatCompletionStream(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    signal?: AbortSignal,
    context?: InferenceRequestContext,
  ): AsyncGenerator<StreamChunk> {
    // The SEND plus the wait for the FIRST meaningful model delta is wrapped by
    // the failover. Once that delta exists, the rest of the stream stays
    // outside it: bytes can then reach the user, so replaying a later failure
    // would duplicate content.
    const stream = await sendWithEndpointFailover(
      async (attemptConfig) => {
        const opened = await this.openStream(
          messages,
          tools,
          attemptConfig,
          signal,
          context,
        );
        // Do not mark an endpoint healthy merely because it returned an HTTP
        // stream handle. It must produce model output first, and an empty
        // stream is safe to retry because no user-visible delta was emitted.
        // The wait itself is bounded (see `non-empty-stream.ts`).
        return requireNonEmptyOpenRouterStream(
          consumeOpenRouterStream(opened, shouldReplayReasoning(attemptConfig.model, REASONING_REPLAY_ENABLED)),
          signal,
        );
      },
      config,
      context,
      this.failoverDeps(),
      // The caller's Stop reaches the capacity backoff too: sitting out an
      // honoured `Retry-After` is a wait like any other.
      signal,
    );

    try {
      // Post-first-chunk (mid-stream) rejections from the async iterator
      // (dropped connection, upstream disconnect) reach here OUTSIDE the
      // `client.chat.send` try/catch above — normalize them the same way so
      // the classifier's own-property signals and the redactor both apply
      // (a raw SDK rejection would otherwise bypass classification metadata
      // AND message redaction).
      yield* stream;
    } catch (err) {
      const normalized = normalizeOpenRouterError(err, "streaming chat completion (mid-stream)", this.displayName);
      // A deadline that cuts the body off mid-stream reaches here as the
      // signal's own `TimeoutError`, which the SDK never wraps, so the
      // normalized error would be a plain `Error` and the attempt would be
      // recorded as `error`, not `timeout` (Kairos R-10). Only its name
      // changes; every own-property the mission classifier reads stays.
      throw isInferenceTimeout(err) ? nameAsInferenceTimeout(normalized) : normalized;
    }
  }

  /**
   * Open ONE streaming send. Extracted so `sendWithEndpointFailover` can re-run
   * exactly this — request build included, since a switched attempt needs a
   * different `provider.order` — without re-entering the generator.
   */
  private async openStream(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    signal: AbortSignal | undefined,
    context: InferenceRequestContext | undefined,
  ): Promise<EventStream<ChatStreamChunk>> {
    const params = buildOpenRouterParams(
      messages,
      tools,
      config,
      true,
      undefined,
      context,
    );

    try {
      // `signal` is a flattened RequestInit field on the SDK's RequestOptions;
      // it cancels the fetch so a chat-turn "stop generating" tears down the
      // HTTP stream (Stage 9-5a). It does NOT merely take precedence over the
      // client timeout — supplying one suppresses that timeout entirely, which
      // is why it goes through `sendOptions` to be composed with the deadline.
      // SDK 1.1.13 no longer narrows the return type per `stream` literal —
      // `asEventStream` re-establishes it with a runtime guard.
      return asEventStream(
        await this.sendChat(
          {
            // The SECOND (and last) conversational send that opts into routing
            // provenance — envelope field, sibling of `chatRequest`. The
            // metadata rides the stream chunks; `consumeOpenRouterStream` logs
            // the first one it sees and carries the serving provider to `done`.
            xOpenRouterMetadata: ROUTING_METADATA_ENABLED,
            chatRequest: { ...params, stream: true },
          },
          signal,
          context,
        ),
        "streaming chat completion",
      );
    } catch (err) {
      throw normalizeOpenRouterError(err, "streaming chat completion", this.displayName);
    }
  }

  // ── getBalance ──────────────────────────────────────────────────

  async getBalance(): Promise<ProviderBalance | null> {
    // The OpenRouter credits endpoints do not exist on Vex Cloud; its VEX
    // balance is the backend account's (`vexCloud.account`), never this path.
    if (this.id === "vexcloud") return null;
    // Try management key endpoint first (richer data)
    try {
      const res = await this.client.credits.getCredits();
      const total = res.data?.totalCredits ?? 0;
      const used = res.data?.totalUsage ?? 0;
      const remaining = total - used;
      const isLow = remaining < OPENROUTER_LOW_BALANCE_USD;

      return {
        available: remaining,
        currency: "USD",
        isLow,
        displayText: `$${remaining.toFixed(2)} USD`,
        total,
      };
    } catch {
      // Management key not available — try regular key metadata
    }

    // Fallback: getCurrentKeyMetadata (works with regular inference keys)
    try {
      const keyInfo = await this.client.apiKeys.getCurrentKeyMetadata();
      const data = keyInfo.data;
      const limit = data?.limit ?? null;
      const limitRemaining = data?.limitRemaining ?? null;

      if (limit != null && limitRemaining != null) {
        const isLow = limitRemaining < OPENROUTER_LOW_BALANCE_USD;
        return {
          available: limitRemaining,
          currency: "USD",
          isLow,
          displayText: `$${limitRemaining.toFixed(2)} USD (limit: $${limit.toFixed(2)})`,
          total: limit,
          usageDaily: data?.usageDaily,
          usageMonthly: data?.usageMonthly,
        };
      }

      // Key has no spending limit — balance unknown but not low
      return null;
    } catch {
      return null;
    }
  }

  // ── calculateCost ───────────────────────────────────────────────
  //
  // Delegates to the pure `computeRequestCost` (testable without a provider
  // instance). It prefers OpenRouter's authoritative `usage.cost` and falls
  // back to the local price-table estimate when that value is absent/invalid.

  calculateCost(usage: InferenceUsage, config: InferenceConfig): RequestCost {
    return computeRequestCost(usage, config);
  }

}
