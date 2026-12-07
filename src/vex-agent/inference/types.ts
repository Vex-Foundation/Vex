/**
 * Inference layer types — shared contract for all providers.
 *
 * Provider-agnostic: no DB, no engine, no transport details.
 * Every provider maps to these types.
 */

import type { JsonSchema } from "../tools/types.js";

// ── Provider config (loaded once at startup) ─────────────────────

/**
 * Reasoning effort exposed to operators (S6/D2). Mirrors the transport enum
 * in `vex-app/src/shared/schemas/reasoning.ts` (an independent literal
 * union — this package does not depend on vex-app). The FULL OpenRouter
 * effort range plus "max", which the installed `@openrouter/sdk` (0.12.79)
 * does not type yet — OpenRouter's live API added it ahead of the pinned
 * SDK; `buildOpenRouterParams`/`toChatRequestEffort` (openrouter/params.ts)
 * map "max" through the SDK's public `unrecognized()` OpenEnum escape hatch.
 */
export type ReasoningEffort =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

/**
 * The efforts a model accepts, from the `/models` catalog's `reasoning` block
 * (normalized in `reasoning-effort.ts`). `none` is a member exactly when the
 * model allows reasoning to be switched off.
 */
export interface ReasoningEffortSupport {
  readonly efforts: readonly ReasoningEffort[];
}

/**
 * One routable endpoint of the configured model, as the failover ranker needs
 * it. This is the PRODUCER CONTRACT between the app's endpoint catalogue (which
 * lives in the Electron main process and may not be imported here — the
 * process-boundary check enforces that) and the runtime's endpoint failover.
 *
 * Provider-agnostic by shape, OpenRouter-shaped in practice. Every field is
 * already VALIDATED by the producer: `tag`/`providerName` non-empty and
 * length-bounded, `uptimePercent` within 0..100, prices in units of per-1M
 * tokens, and `null` used honestly for "the catalogue reported nothing usable"
 * rather than a zero that would read as free or as 0 % uptime.
 */
export interface EndpointCandidate {
  /**
   * Unique routing identifier — the value that becomes `provider.order[0]`.
   * NEVER `providerName`: display names are non-unique (`anthropic` vs
   * `anthropic/2`), so pinning on one is ambiguous.
   */
  readonly tag: string;
  /** Display name. Non-unique; never used for routing. */
  readonly providerName: string;
  /**
   * Ranking key (owner decision 1: highest uptime, not cheapest). Percentage,
   * preferring the catalogue's 1-day window so the comparison is like-for-like;
   * `null` ⇒ insufficient data, which must sort LAST.
   */
  readonly uptimePercent: number | null;
  /**
   * The ENDPOINT's own context window, which can differ from the model's
   * headline window. Re-resolved into `contextLimit` on a switch (owner
   * decision 7) so compaction cannot band against the wrong window.
   */
  readonly contextLength: number | null;
  /** Per-1M-token prices. `null` ⇒ unreported; never coerced to 0. */
  readonly inputPricePerM: number | null;
  readonly outputPricePerM: number | null;
  readonly cachePricePerM: number | null;
  readonly cacheWritePricePerM: number | null;
  readonly reasoningPricePerM: number | null;
}

export interface InferenceConfig {
  /** Provider identifier, e.g. "openrouter". */
  provider: string;
  /** Model ID, e.g. "anthropic/claude-sonnet-4" */
  model: string;
  /**
   * EFFECTIVE context window in tokens: `min(AGENT_CONTEXT_LIMIT, the model's
   * real window from the `/models` catalog)`. The env value alone is an
   * operator throttle and can exceed what the model accepts; banding against
   * it would put every pressure band above the provider's hard limit. See
   * `inference/context-window.ts`. Resolved once per `loadConfig()` fetch and
   * read once at turn setup, so an active turn never surprise-shrinks.
   */
  contextLimit: number;
  /**
   * Pinned OpenRouter endpoint `tag` from `OPENROUTER_ENDPOINT_TAG` (the
   * wizard's provider select). Undefined ⇒ "Auto": no `provider.order`, so
   * OpenRouter's own routing (and its sticky `session_id`) applies. Set,
   * it becomes `order: [tag] + allowFallbacks: false` — see
   * `openrouter/provider-prefs.ts` for why the trade-off is not additive.
   */
  endpointTag?: string;
  /**
   * Endpoints the failover may switch TO when the pinned one runs out of
   * capacity. Injected by the app's endpoint catalogue (the producer contract —
   * see {@link EndpointCandidate}); ABSENT means "no injected list", and the
   * runtime then reads the same route itself through the SDK client it already
   * holds. Injection wins when present: the app's catalogue is the one the user
   * actually chose from, so a switch cannot land on an endpoint the wizard
   * filtered out.
   */
  endpointCandidates?: readonly EndpointCandidate[];
  /** Sampling temperature. */
  temperature?: number;
  /** Max output tokens per response — from AGENT_MAX_OUTPUT_TOKENS env */
  maxOutputTokens: number;
  // Kairos stream bounds (Phase 2B), in ms, from the `AGENT_*_TIMEOUT_MS` /
  // `AGENT_INFERENCE_ROUND_DEADLINE_MS` env fields (`src/lib/agent-config.ts`).
  // Enforced by `runStreamingInference` on model inference only. `0` or
  // ABSENT disables a bound, so a config built without them behaves exactly
  // as before; `loadConfig()` always sets all four.
  /** Request start → first chunk of any type. */
  firstChunkTimeoutMs?: number;
  /** Longest silence between two chunks after the first. */
  streamIdleTimeoutMs?: number;
  /** First reasoning chunk → first content or tool-call delta. */
  reasoningOnlyTimeoutMs?: number;
  /** Total wall clock for the round: stream, failover retries, fallback. */
  inferenceRoundDeadlineMs?: number;
  /**
   * The model's advertised max completion tokens (the `/models` catalog's
   * `top_provider.max_completion_tokens`, validated). Absent when the catalog
   * does not report one. Only read by the answer-headroom policy
   * (`openrouter/answer-headroom.ts`), which never raises `max_tokens` above it
   * and does not raise at all when it is absent.
   */
  modelMaxCompletionTokens?: number;
  /** Price per 1M input tokens. */
  inputPricePerM: number;
  /** Price per 1M output tokens. */
  outputPricePerM: number;
  /** Pricing currency */
  priceCurrency: PriceCurrency;
  /** Price per 1M cached input tokens, when reported by the provider. */
  cachePricePerM: number | null;
  /**
   * Price per 1M cache-WRITE tokens (explicit-cache models only, e.g.
   * Anthropic 1.25×/2× input price). `null` when the provider catalog does
   * not report a write price — auto-prefix-cache providers (OpenAI,
   * DeepSeek, Gemini) charge nothing extra for writes.
   */
  cacheWritePricePerM: number | null;
  /** Price per 1M reasoning tokens, when reported by the provider. Pricing
   * only (D6) — does NOT gate whether a `reasoning` param is sent; see
   * `supportsReasoningEffort` below. */
  reasoningPricePerM: number | null;
  /**
   * Whether the configured model advertises the OpenRouter `reasoning_effort`
   * request parameter (from the `/models` catalog's `supported_parameters`,
   * derived once per `loadConfig()` fetch — see `openrouter.ts`). This is
   * the SOLE gate for whether `buildOpenRouterParams` may attach a
   * `reasoning.effort` value at all; independent of `reasoningPricePerM`.
   */
  supportsReasoningEffort: boolean;
  /**
   * The model's supported effort set, when the catalog reports one. `null` or
   * absent means unknown: a clamp then leaves the requested effort unchanged.
   * Only read by `reasoning-effort.ts` (mission clamp, background-call effort).
   */
  reasoningSupport?: ReasoningEffortSupport | null;
  /**
   * Per-TURN reasoning effort requested by the operator (S6/D6). NEVER set
   * by `loadConfig()` — the engine entry point stamps it onto its
   * caller-owned config copy for that turn only. `buildOpenRouterParams`
   * sends it verbatim ONLY when BOTH an explicit value is present here AND
   * `supportsReasoningEffort` is true; no explicit effort → NO reasoning
   * param at all (the forced "medium" default is retired — the provider's
   * own model default applies). An explicit `"none"` is sent verbatim, not
   * treated as "omit".
   */
  reasoningEffort?: ReasoningEffort;
  /**
   * The effort sent when no explicit `reasoningEffort` is set. Set by
   * `loadConfig()` ONLY for Vex Cloud, from its `/v1/models` row
   * (`reasoning.default_effort`, with `mandatory: true`): Vex Cloud always
   * receives an effort (owner decision D10), so the answer headroom and the
   * reservation are sized for the effort that actually runs. Absent in
   * bring-your-own-key mode, where "no explicit effort" still means no
   * `reasoning` param at all.
   */
  reasoningEffortDefault?: ReasoningEffort;
}

export type PriceCurrency = "USD";

// ── Model info (provider-neutral) ────────────────────────────────

/**
 * A model's list price, per 1M tokens. Only built when the provider reports
 * BOTH the input and the output price; anything less is no price at all
 * (`ModelInfo.price === null`), never a zero that would read as free.
 */
export interface ModelPrice {
  readonly currency: PriceCurrency;
  readonly inputPerM: number;
  readonly outputPerM: number;
  /** `null` when the provider reports no cache-read price. */
  readonly cacheReadPerM: number | null;
  /** `null` when the provider reports no cache-write price. */
  readonly cacheWritePerM: number | null;
  /** `null` when the provider reports no separate reasoning price. */
  readonly reasoningPerM: number | null;
}

/**
 * What a provider knows about one model, in terms every caller can read
 * without knowing which provider answered. Every field is `null` when the
 * provider did not report it: unknown is never coerced into a number or a
 * `false` that would read as a real answer.
 */
export interface ModelInfo {
  readonly model: string;
  /** The model's own context window in tokens. */
  readonly contextWindow: number | null;
  /** The most tokens one completion may produce. */
  readonly maxOutputTokens: number | null;
  /** List price; `null` means unpriced, not free. */
  readonly price: ModelPrice | null;
  /** Whether the model accepts tool definitions. */
  readonly supportsTools: boolean | null;
  /** Whether the model accepts a reasoning effort. */
  readonly supportsReasoning: boolean | null;
}

// ── Per-request usage ────────────────────────────────────────────

export interface InferenceUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Cached input tokens (OpenRouter) — reduces prompt cost */
  cachedTokens?: number;
  /**
   * Tokens written to the prompt cache this request. OpenRouter returns
   * this ONLY for explicit-cache models with cache-write pricing
   * (`promptTokensDetails.cacheWriteTokens`); absent ⇒ treat as 0.
   */
  cacheWriteTokens?: number;
  /** Reasoning tokens (OpenRouter extended thinking) — separate pricing */
  reasoningTokens?: number;
  /**
   * Authoritative per-request cost reported by the provider (OpenRouter
   * `usage.cost`, USD). Present on every response now that usage accounting
   * is always-on; `null`/`undefined` when the provider did not report it, in
   * which case cost falls back to the local price-table estimate. Never
   * forwarded to the renderer stream preview (stripped at the stream bridge).
   */
  cost?: number | null;
}

// ── Tool calling ─────────────────────────────────────────────────

export interface ParsedToolCall {
  /** Tool call ID — must be preserved for round-trip with provider */
  id: string;
  /** Function name */
  name: string;
  /** Parsed arguments object */
  arguments: Record<string, unknown>;
}

// ── Inference response (non-streaming) ───────────────────────────

export interface InferenceResponse {
  /** Text content — null when tool calls returned */
  content: string | null;
  /** Tool calls — null when text returned */
  toolCalls: ParsedToolCall[] | null;
  /** Token usage from this request */
  usage: InferenceUsage;
  /** Reasoning output (OpenRouter extended thinking) */
  reasoning?: string | null;
  /**
   * Provider's terminal reason for the completion (`stop`, `tool_calls`,
   * `length`, `content_filter`, …). An OPEN provider enum carried VERBATIM —
   * never exhaustively switched on; an unrecognized label is legal data, so
   * any consumer needs a total default branch. `null` when the provider did
   * not report one (or the turn was aborted before it arrived).
   *
   * Persisted to `usage_log.finish_reason` (migration 055) and logged. In THIS
   * package it is record-only; the turn loop reads it to tell a truncated
   * round (`length`) from a malformed or blank one (`classifyInferenceRound`).
   */
  finishReason?: string | null;
  /**
   * Provider's generation identifier for this request — the key that ties a
   * `usage_log` row to OpenRouter's own activity log. `null` when unreported.
   * The streaming and buffered paths are contractually behaviour-equivalent,
   * so both populate it.
   */
  generationId?: string | null;
  /**
   * Upstream provider that actually SERVED this request, from the routing
   * metadata we opt into on conversational sends
   * (`endpoints.available[].selected.provider`). Persisted to
   * `usage_log.serving_provider` (migration 059) — `usage_log.provider` only
   * ever said `'openrouter'`, so per-request routing was unanswerable.
   *
   * The router's provider NAME, not the routable endpoint `tag`: the installed
   * SDK's `EndpointInfo` is `{model, provider, selected}` and carries no tag.
   * `null`/absent when the response reported no usable routing metadata —
   * including every background one-shot, which deliberately does not request
   * it.
   */
  servingProvider?: string | null;
  /**
   * How many tool calls the provider returned that could not be assembled
   * into a `ParsedToolCall` and were therefore dropped: arguments that are
   * not valid JSON (cut off by the output limit, or simply malformed), or a
   * call with no id or no name. `0` on every response that dropped nothing.
   *
   * Dropped calls never appear in `toolCalls`, so without this count a batch
   * that lost one of its calls is indistinguishable from a complete one. The
   * turn loop reads it to refuse the WHOLE batch (`classifyInferenceRound`):
   * dispatching the surviving calls of a batch the model did not finish
   * writing would act on a plan that was never completed.
   */
  malformedToolCallCount: number;
  /**
   * Provider reasoning to hand back on this round's assistant tool-call
   * message within the same turn-loop run (Kairos R-7). Present only when
   * reasoning replay is switched on for the model's family and the round's
   * details were replayable; absent otherwise. Opaque and memory-only: never
   * persisted, logged, or sent to the renderer.
   */
  reasoningReplay?: ReasoningReplayPayload | null;
}

/**
 * Opaque, memory-only carrier of one round's provider reasoning for replay
 * within the live tool loop (Kairos R-7). The inference provider that created
 * it is the only code that can read its content; everything else sees a
 * count. Its JSON form is a count, so an accidental log or dump cannot leak
 * encrypted or raw reasoning.
 */
export interface ReasoningReplayPayload {
  readonly detailCount: number;
  /** UTF-8 bytes of the details' JSON, for bounds and sanitised telemetry. */
  readonly byteLength: number;
  toJSON(): string;
}

// ── Streaming chunk ──────────────────────────────────────────────

export type StreamChunkType =
  | "content"
  | "tool_call_delta"
  | "reasoning"
  | "usage"
  | "error"
  | "done";

export interface StreamChunk {
  type: StreamChunkType;

  // content
  text?: string;

  // tool_call_delta — streamed incrementally by index
  toolCallIndex?: number;
  toolCallId?: string;
  toolCallName?: string;
  toolCallArgsDelta?: string;

  // reasoning
  reasoningText?: string;

  // usage (final chunk)
  usage?: InferenceUsage;

  // error
  errorMessage?: string;
  errorCode?: number;
  /**
   * Canonical OpenRouter error type from the chunk's `error.metadata.errorType`
   * (`ApiErrorType`). An OPEN enum — carried verbatim, never mapped to a closed
   * set here. The sibling `providerCode` is deliberately not carried: it is
   * free-form upstream text.
   */
  errorType?: string;

  /**
   * Provider finish reason, present on `done` chunks. Carried for ALL reasons
   * the provider reports — including `length`, `content_filter` and labels
   * this SDK version does not enumerate — so a truncated completion is
   * distinguishable after the fact. Open enum: needs a total default branch.
   */
  finishReason?: string;

  /**
   * Provider generation id, echoed on stream chunks. Emitted on the `done`
   * chunk so the consumer can attribute the completion without inspecting
   * every chunk.
   */
  generationId?: string;

  /**
   * Upstream provider that served this stream, from the routing metadata the
   * router puts on an early chunk. Emitted on the `done` chunk alongside
   * `generationId`, for the same reason: the consumer should not have to
   * inspect every chunk to attribute the completion.
   */
  servingProvider?: string;

  /**
   * Replayable reasoning for the completion, on `done` chunks only (Kairos
   * R-7, switched). Never forwarded to the stream bus: `toStreamDeltaEvent`
   * maps a `done` chunk to `{kind: "done"}` and nothing else.
   */
  reasoningReplay?: ReasoningReplayPayload;
}

// ── Provider balance ─────────────────────────────────────────────

export interface ProviderBalance {
  /** Available balance for inference */
  available: number;
  /** Balance currency */
  currency: PriceCurrency;
  /** Whether below alert threshold */
  isLow: boolean;
  /** Human-readable display string, e.g. "$12.50 USD". */
  displayText: string;
  /** Total balance (credits purchased or ledger total) */
  total?: number;
  /** Daily usage — OpenRouter only */
  usageDaily?: number;
  /** Monthly usage — OpenRouter only */
  usageMonthly?: number;
}

// ── Request cost breakdown ───────────────────────────────────────

export interface RequestCost {
  /**
   * Total cost for this request, or `null` when it is UNKNOWN: the provider
   * reported no cost and has no price for the model. Never 0 for unknown, which
   * would claim the request was free; the turn stores `null` (migration 189).
   * OpenRouter and Vex Inference always price, so they always return a number.
   */
  totalCost: number | null;
  /** Cost currency */
  currency: PriceCurrency;
  /** Detailed breakdown */
  breakdown: {
    /** Cost for prompt tokens (standard rate) */
    promptCost: number;
    /** Cost for completion tokens (standard rate) */
    completionCost: number;
    /** Amount saved due to cached tokens (positive = savings) */
    cachedSavings: number;
    /** Additional cost for reasoning tokens above standard completion rate */
    reasoningCost: number;
  };
}

// ── Messages (provider-agnostic) ─────────────────────────────────

export type ProviderMessageRole = "system" | "user" | "assistant" | "tool";

/**
 * Cache-segment marker set by the ENGINE (`buildTurnEnvelope` knows the
 * segment boundaries — mid-tape system rows and the summary are not
 * distinguishable by role alone). The inference layer is purely mechanical:
 * it places provider cache breakpoints ONLY where a hint says so, never by
 * positional heuristics.
 *
 * - `static_prefix`: the stable system prefix (breakpoint A candidate).
 * - `summary`: post-compact rolling summary — never gets a breakpoint.
 * - `history_tail`: LAST non-empty history message (breakpoint B candidate),
 *   marked AFTER `repairOrphanedToolCalls` so it sits on the final tape.
 * - `turn_state`: trailing per-call state — never gets a breakpoint.
 */
export type ProviderMessageCacheHint =
  | "static_prefix"
  | "summary"
  | "history_tail"
  | "turn_state";

export interface ProviderMessage {
  role: ProviderMessageRole;
  content: string;
  /** For tool result messages: links back to the tool call */
  toolCallId?: string;
  /** For assistant messages: tool calls made in this turn */
  toolCalls?: ProviderToolCallRef[];
  /** Cache-segment marker — see {@link ProviderMessageCacheHint}. */
  cacheHint?: ProviderMessageCacheHint;
  /**
   * Reasoning replay for an assistant tool-call message (Kairos R-7). Set
   * only by the turn loop's in-memory replay store, and only emitted on the
   * wire when the provider's family gate allows it.
   */
  reasoningReplay?: ReasoningReplayPayload;
}

export interface ProviderToolCallRef {
  id: string;
  command: string;
  args: Record<string, unknown>;
}

// ── Tool definition (OpenAI-compatible) ──────────────────────────

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    /**
     * OpenAI-compatible JSON Schema. Strictly typed via `JsonSchema` rather
     * than `Record<string, unknown>` so engine-side `toToolDefinitions`
     * doesn't need `as unknown as Record<...>` casts.
     * Providers pass this through to the upstream API unchanged.
     */
    parameters: JsonSchema;
  };
}

// ── Request context (sticky provider routing) ────────────────────

/**
 * Identity of the conversation/mission a request belongs to.
 *
 * OpenRouter groups requests that share a sticky routing key onto the SAME
 * upstream provider, which keeps the prompt cache warm across a multi-turn
 * agent loop. Left to itself it DERIVES that key by hashing the opening
 * messages — which is exactly what Vex's tape cannot guarantee, because
 * compaction inserts a summary system message and shifts the history mid-run.
 * Passing an explicit id instead makes the grouping stable across that drift.
 *
 * Threaded ONLY through the core conversational/tool turns (streaming plus its
 * buffered fallback). Background work — the memory judge, entity extraction,
 * regime worker and compaction chunker — deliberately stays ungrouped: those
 * are one-shot calls that share no prefix with the conversation, so grouping
 * them would pin an unrelated provider without any cache benefit.
 */
export interface InferenceRequestContext {
  /** Conversation this request belongs to. */
  readonly sessionId: string;
  /** Mission run this request belongs to, when the turn is part of one. */
  readonly missionRunId: string | null;
  /**
   * Observer for runtime measurement: called once per capacity failure the
   * endpoint failover absorbs, with its bounded `reasonClass`. Observation
   * only - the failover swallows anything it throws.
   */
  readonly onCapacityFailure?: (reasonClass: string) => void;
}

// ── Request size (optional provider measure) ─────────────────────

/** What a provider needs to measure one conversational request body. */
export interface RequestBodyMeasureArgs {
  readonly messages: ProviderMessage[];
  readonly tools: ToolDefinition[];
  readonly config: InferenceConfig;
  readonly context?: InferenceRequestContext;
}

// ── Session routing (optional provider hook) ─────────────────────

/**
 * How a provider that can move a session between endpoints of one model
 * reports where the session currently runs. Only OpenRouter implements it
 * (its endpoint failover, `openrouter/endpoint-failover.ts`); every other
 * provider has no hook, and a session's config then passes through unchanged.
 *
 * Callers never use the hook directly: they go through `session-routing.ts`,
 * which handles the provider without one.
 */
export interface SessionRoutingHook {
  /**
   * The session's CURRENT effective config: the endpoint it already switched
   * to, with that endpoint's price and context window. Returns the config it
   * was handed until the session has actually switched.
   */
  resolve(config: InferenceConfig, sessionId: string): Promise<InferenceConfig>;
  /**
   * The endpoint the session switched to on `model`, read from memory with no
   * IO, or `null` when it has not switched.
   */
  switchedEndpointTag(sessionId: string, model: string): string | null;
  /** Drop the in-memory routing state for one session and model. */
  clear(sessionId: string, model: string): void;
}

// ── Provider interface ───────────────────────────────────────────

export interface InferenceProvider {
  readonly id: string;
  readonly displayName: string;

  /**
   * Optional session routing (endpoint failover). Absent on every provider
   * that routes upstream itself or has a single endpoint per model.
   */
  readonly sessionRouting?: SessionRoutingHook;

  /**
   * Load inference configuration (model, pricing, context limit).
   *
   * Called per turn but expected to cache: a successful fetch is reused for a
   * provider-defined TTL, refreshed on demand after the TTL, and may be served
   * stale on a transient metadata failure. Returns null when the model is absent from
   * the provider catalog (misconfig/delisting) or when the very first fetch
   * fails (no last-good to fall back on). The returned object is owned by the
   * caller — implementations must not hand out a shared mutable reference.
   *
   * `options.model` loads a catalogue model other than the configured default
   * (a session's own pick, F06); absent means the default, exactly as before.
   * The cache is per model.
   */
  loadConfig(options?: { readonly model?: string }): Promise<InferenceConfig | null>;

  /**
   * What this provider knows about `model`: context window, output cap, price,
   * tool and reasoning support. `null` when the provider's catalogue does not
   * list the model or could not be read. Unlike `loadConfig`, nothing here is
   * clamped by operator settings and nothing unknown is filled in.
   */
  describeModel(model: string): Promise<ModelInfo | null>;

  /**
   * Exact UTF-8 size of the request body this provider would send for these
   * messages, tools and config, or `null` when the request could not be
   * encoded. Optional: the pre-inference ceiling FAILS CLOSED for a provider
   * that cannot measure, it never guesses.
   */
  measureRequestBodyBytes?(args: RequestBodyMeasureArgs): number | null;

  /**
   * Whether this provider hands a round's reasoning back on the next request
   * for `model` (Kairos R-7 reasoning replay). Optional: absent means never,
   * and the turn loop then keeps no replay at all.
   */
  replaysReasoningFor?(model: string): boolean;

  /**
   * Non-streaming chat completion with tool calling.
   * Used by: inference loop (tool calling round-trip).
   *
   * `context` groups the request for sticky provider routing. It is optional so
   * existing callers and test doubles stay valid; the buffered fallback in
   * `runStreamingInference` passes the SAME context as the streaming attempt it
   * replaces, so both are grouped as one session (see the revised contract note
   * on `RunStreamingInferenceOptions.context` — endpoint failover CAN move a
   * session to a different endpoint, and records which one served each
   * request).
   *
   * `signal` cancels the in-flight HTTP request. The buffered fallback passes
   * the turn's signal, so a "stop generating" that lands after the stream has
   * already fallen back still tears the request down instead of leaving it to
   * burn tokens nobody is waiting for.
   */
  chatCompletion(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    context?: InferenceRequestContext,
    signal?: AbortSignal,
  ): Promise<InferenceResponse>;

  /**
   * Simple non-streaming completion without tools.
   * Used by: compaction chunker, memory judge, entity extraction, regime worker.
   *
   * `responseFormat` is typed `unknown` here on purpose: this interface is
   * provider-agnostic (no transport details), but the concrete
   * `OpenRouterProvider` takes a typed OpenRouter format object in this
   * position, and the structural `JudgeProvider` (memory/manager/judge.ts)
   * already declares it the same way. Declaring the position keeps the
   * trailing `signal` at the SAME index on every one of those surfaces.
   *
   * `signal` cancels the in-flight HTTP request. Every background caller passes
   * an `AbortSignal.timeout(...)` so a call that outlives its deadline is
   * actually cancelled rather than abandoned mid-flight.
   */
  chatCompletionSimple(
    messages: ProviderMessage[],
    config: InferenceConfig,
    responseFormat?: unknown,
    signal?: AbortSignal,
  ): Promise<{ content: string; usage: InferenceUsage }>;

  /**
   * Streaming chat completion with tool calling.
   * Used by: UI chat (text deltas + tool call deltas).
   *
   * `signal` (Stage 9-5a) cancels the in-flight HTTP stream for chat-turn
   * "stop generating". When omitted, the stream runs to completion as before.
   *
   * `context` groups the request for sticky provider routing (see
   * `InferenceRequestContext`).
   */
  chatCompletionStream(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    signal?: AbortSignal,
    context?: InferenceRequestContext,
  ): AsyncGenerator<StreamChunk>;

  /**
   * Get current provider balance/credit state.
   * Returns null if provider doesn't expose balance.
   */
  getBalance(): Promise<ProviderBalance | null>;

  /**
   * Calculate cost for a single request using provider-specific pricing.
   * Accounts for provider-specific cache and reasoning pricing.
   */
  calculateCost(usage: InferenceUsage, config: InferenceConfig): RequestCost;
}
