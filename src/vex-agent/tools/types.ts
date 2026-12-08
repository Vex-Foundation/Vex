/**
 * Tool system types - shared between internal tools and protocol tools.
 *
 * This module defines what a tool looks like to the LLM (ToolDef),
 * what a tool call looks like from the engine (ToolCallRequest),
 * and what a tool returns (ToolResult).
 */

import type { ActionKind } from "./taxonomy.js";
import type { SafetyVerdict } from "@vex-agent/db/repos/swap-prequotes.js";
import type { JupiterFeePreview } from "@tools/solana-ecosystem/jupiter/jupiter-swaps/fee-swap.js";
import type { VexFeePreview } from "./protocols/prequote/fee-disclosure.js";
import type { LendBorrowRiskPreview } from "@tools/solana-ecosystem/jupiter/jupiter-lend/borrow-api/risk-preview-types.js";

// ── Tool definition (what LLM sees) ─────────────────────────────

/**
 * Session-aware visibility rules for a tool. Orthogonal to `requiresEnv`
 * and `proactive` (those stay as-is). When omitted, the tool
 * is visible under the existing filter chain only - no session-context gating.
 *
 * Evaluated inside `getOpenAITools` against a `ToolVisibilityContext`. Handler
 * code SHOULD still defense-in-depth its own preconditions in `InternalToolContext`
 * (PR-3 extended that too with `sessionKind` + `contextUsageBand`) - the
 * visibility filter only controls what the LLM sees, not what it can be made
 * to attempt.
 */
export interface ToolVisibility {
  /**
   * Minimum context-usage band at which the tool becomes visible.
   * `"warning"` → visible when band is `warning`, `barrier`, or `critical`.
   * `"barrier"` → visible only when band is `barrier` or `critical` (PR2).
   * `"critical"` → visible only when band is `critical`.
   * Undefined → visible in all bands.
   */
  band?: "warning" | "barrier" | "critical";
  /**
   * True → require an active mission run (`missionRunActive === true`).
   * Used by autonomy primitives that only a mission run can act on.
   */
  requiresMissionActiveRun?: boolean;
  /**
   * True → require a session that can act on its own between user messages:
   * an active mission run, OR an agent session with `permission: "full"`.
   *
   * Owner decree 2026-08-03, from the live "unlimited thoughts" incident. The
   * only tool wearing this gate is `LoopDefer`, and the incident was exactly
   * its absence: a Full-Autonomous agent session waiting for a bridge to fill
   * had no way to sleep, so it burned iterations re-reading state that could
   * not have changed yet. The substrate always supported the shape - the wake
   * row's `mission_run_id` is nullable and the executor has an agent-session
   * branch - only the agent-facing tool was withheld.
   *
   * RESTRICTED agent sessions stay excluded on purpose: a human is in the loop
   * there, so parking removes the user's turn and buys no autonomy.
   */
  requiresAutonomousLoop?: boolean;
  /** True → require an active mission run specifically (same as above today). */
  requiresMissionRun?: boolean;
  /** True → require mission setup/edit (`sessionKind === "mission"` and no active run). */
  requiresMissionSetup?: boolean;
  /** True → hide in `sessionKind === "agent"` sessions. */
  hiddenInAgent?: boolean;
  /** True → hide during mission setup (`sessionKind === "mission"` and no active run). */
  hiddenInMissionSetup?: boolean;
  /**
   * True → hide while a mission is running (`missionRunActive === true`).
   * Agent sessions and mission setup still see the tool. For a tool that needs
   * a person at the screen: nobody is waiting on a running mission's turn.
   * This gate only controls what the LLM sees; the dispatcher does not enforce
   * visibility, so a handler that must not run there refuses by itself too.
   */
  hiddenInMissionRun?: boolean;
  /**
   * True → hide unless the session has active narrative memory chunks
   * (`ToolVisibilityContext.hasSessionMemory === true`). Used by
   * `SessionMemorySearch` / `SessionMemoryResolve` so they never appear in a
   * fresh session with nothing to recall (chunks are produced by Track-2
   * compaction). The handler still short-circuits as defense-in-depth - this
   * gate only controls what the LLM sees, not what it can be made to attempt.
   */
  requiresSessionMemory?: boolean;
  /**
   * True → show only when session-scoped plan-mode is enabled
   * (`ToolVisibilityContext.planMode === true`). Used by `PlanWrite` so the
   * plan-authoring tool appears only when the user opted into plan-mode.
   * Combined with `hiddenInMissionSetup` it yields: visible in agent sessions
   * and active mission runs (plan-mode on), hidden during mission setup and
   * whenever plan-mode is off. The handler also re-checks DB state as
   * defense-in-depth - this gate only controls what the LLM sees.
   */
  requiresPlanMode?: boolean;
  /**
   * True → show only when the session has a VALIDATED prepared compaction
   * summary (`ToolVisibilityContext.hasCompactionSummaryReady === true`).
   * Used by `CompactApply`, whose whole precondition is readiness rather
   * than a pressure band: preparation routinely completes while the session
   * is still in the warning band, and hiding the tool until barrier would
   * withhold the cheapest moment to take it.
   *
   * Deliberately NOT a band gate: that would key the tool off pressure,
   * which is the wrong axis here.
   */
  requiresSummaryReady?: boolean;
  /**
   * True -> show only while the inference provider is Vex Inference AND a
   * Vex Inference session is held AND the desktop host is mounted
   * (`internal/vex-inference/host.ts`, `vexInferenceToolAvailability`).
   * Read per request from the environment the main process maintains, like
   * `requiresEnv`, so a provider switch, a sign-out or a vault lock removes
   * the tools from the next request. The handlers re-check and refuse by
   * name with the typed reason.
   */
  requiresVexInference?: boolean;
}

/**
 * Pressure-safety classification - orthogonal to `mutating`.
 *
 * `mutating` is permission-gated (restricted vs full session permission)
 * and tells the approval queue whether the call needs explicit user
 * approval. `pressureSafety` is band-gated (PR2) and tells the dispatcher
 * whether the call is allowed when context pressure forces a compaction
 * before further work.
 *
 * Bands `barrier` and `critical` block calls where `pressureSafety ===
 * "mutating"`. `read_only` and `safe_at_barrier` pass through.
 */
export type PressureSafety =
  | "safe_at_barrier"
  | "read_only"
  | "mutating";

/**
 * What VEX'S OWN FEE does on one tool, as a machine-readable fact.
 *
 * It exists because the fee lived exclusively in prose: `vex_ToolDescribe`
 * could answer a question about the user's money only with `known: false`, and
 * an agent whose client had cut the description's tail had nowhere left to read
 * it. A rate is NEVER written as a literal on a tool - it is imported from the
 * constant the executor charges from (`./vex-fee-notes.ts`), and
 * `__tests__/vex-agent/tools/tool-contract-fields.test.ts` cross-checks every
 * authored entry against those constants, so the stated fee and the charged fee
 * cannot drift.
 *
 * Two arms, because "no fee" is a claim that needs its own reason. An ABSENT
 * field is a third state meaning "not authored", which `vex_ToolDescribe`
 * reports as absent rather than as free - silence must never read as zero on a
 * money path.
 */
export type ToolVexFee =
  | {
    /** Whole basis points of the INPUT asset, from the venue's own constant. */
    readonly bps: number;
    /** WHEN it is charged, on what base, and how it is collected. */
    readonly when: string;
  }
  | {
    readonly none: true;
    /** WHY nothing is charged. Read by an agent asked what an action cost. */
    readonly reason: string;
  };

export interface ToolDef {
  /** Unique tool name - used by LLM in tool_calls */
  name: string;
  /** Human-readable description for LLM context */
  description: string;
  /** JSON Schema for parameters */
  parameters: JsonSchema;
  /** Internal = handled in-process, protocol = via discover+execute */
  kind: "internal" | "protocol";
  /** Whether this tool modifies state (trades, transfers, posts). Permission-gated. */
  mutating: boolean;
  /**
   * Pressure-safety classification. REQUIRED - every tool MUST be deliberately
   * classified so the dispatcher knows whether to block at barrier/critical.
   */
  pressureSafety: PressureSafety;
  /**
   * Action taxonomy - explicit side-effect classification (see `./taxonomy.ts`).
   * REQUIRED - every tool MUST be deliberately classified so puzzle 5 phase 2+
   * (approval intents, wallet intents, audit) can make policy decisions
   * without re-deriving from the loose `mutating` boolean. Mirrors the
   * `pressureSafety` invariant: the compiler enforces classification at
   * registration time.
   */
  actionKind: ActionKind;
  /** If true, tool is only available in restricted/full modes */
  proactive?: boolean;
  /** ENV var required for this tool. If set and ENV is empty, tool is hidden. */
  requiresEnv?: string;
  /** Show tool ONLY when this env var is NOT set. Inverse of requiresEnv. For setup/config tools. */
  showOnlyWhenEnvMissing?: string;
  /**
   * Session-aware visibility rules. When omitted, the tool is subject only
   * to the existing filter chain (requiresEnv, proactive).
   * See `ToolVisibility` for the individual gates.
   */
  visibility?: ToolVisibility;
  /**
   * THE RESULT SHAPE, in the tool's own words, as a field rather than a
   * sentence buried in {@link ToolDef.description}.
   *
   * Nine always-loaded descriptions had to give up their field-by-field RETURNS
   * list to fit the 2048 characters a client shows
   * (`mcp/inventory/types.ts`), and they end "Full contract:
   * vex_ToolDescribe." This field is WHERE THAT TEXT WENT: the pointer is only
   * honest if the reader it names can serve the text, and a tool RESULT is the
   * one surface no client truncates.
   *
   * For a tool whose description still carries its RETURNS sentence inline the
   * value is that SAME sentence, and
   * `__tests__/vex-agent/tools/tool-contract-fields.test.ts` asserts the
   * description contains it verbatim, so the two cannot drift apart. For a
   * moved one the same suite asserts the text equals what the description used
   * to say, byte for byte.
   *
   * Absent means "not authored", which `vex_ToolDescribe` reports as absent.
   * It never means "returns nothing".
   */
  returns?: string;
  /** Vex's own fee on this tool. See {@link ToolVexFee}. */
  vexFee?: ToolVexFee;
  /**
   * WHO OWNS THE APPROVAL of this mutating tool. Absent: the dispatcher's
   * generic restricted-mode gate (`dispatcher/protocol-route.ts`) stops the
   * call before its handler and the card is the argument-derived preview.
   *
   * `"handler"`: the handler decides authority itself and the generic gate
   * is skipped. Allowed only for a handler that (a) never executes in a
   * restricted session without an authority it proves from trusted state,
   * (b) asks for approval only with a `preparedApprovalBinding` carrying the
   * complete card, and (c) verifies on the approved resume that the approval
   * is bound to that card. `tools/__tests__` pins the allow-list.
   */
  approvalOwner?: "handler";
}

/**
 * Property value within a JsonSchema. Recursive - supports nested objects
 * (`properties`/`required`/`additionalProperties`) and arrays (`items`).
 *
 * Phase 0 widened this from the original 3-field shape (`{type, description?, enum?}`)
 * to support strict-mode requirements from OpenAI/Azure: `items` on arrays is
 * mandatory, `additionalProperties: false` must be settable on nested objects.
 * The full per-provider projection layer (Phase 1 of the long-term plan) builds
 * on this baseline shape.
 */
interface JsonSchemaPropertyShape {
  description?: string;
  enum?: string[];
  /** Schema of array elements. Required by OpenAI strict + Azure when type === "array". */
  items?: JsonSchemaProperty;
  /** Nested-object property map. */
  properties?: Record<string, JsonSchemaProperty>;
  /** Required keys of a nested object. */
  required?: string[];
  /** When false on an object, rejects extra keys (OpenAI strict requirement). */
  additionalProperties?: boolean;
  /**
   * VALUE BOUNDS, all optional and all unset by the provider-facing compiler
   * (`registry/khalani.ts::paramsToJsonSchema`) - nothing that reaches a model
   * provider emits them today, so adding them changes no existing schema byte.
   *
   * They exist for the STRICT MCP projection
   * (`mcp/inventory/strict-schema.ts`), whose contract is that anything its
   * schema admits, `validateProtocolParams` also admits. Expressing the
   * runtime's own bounds is the only way that can be true: a basis-point param
   * the runtime requires to be a whole non-negative number cannot be advertised
   * as a bare `number`, and a `minItems`-less array advertises an empty list the
   * runtime rejects.
   */
  minimum?: number;
  multipleOf?: number;
  minItems?: number;
  minLength?: number;
  /**
   * An anchored regular expression (JSON Schema `pattern`, ECMA-262 with the
   * `u` flag under Ajv). Strict MCP projection only, same contract as the bounds
   * above: it states the comma-separated spelling of a closed-list param that
   * `validateProtocolParams` admits member by member.
   */
  pattern?: string;
}

/** The ordinary single-`type` property - what almost every param compiles to. */
export interface JsonSchemaTypedProperty extends JsonSchemaPropertyShape {
  type: string;
  anyOf?: never;
}

/**
 * A property that accepts one of several shapes, e.g. a param declared
 * `acceptsStringArray` compiling to string | string[].
 *
 * `type` is ABSENT here by construction. JSON Schema conjoins sibling keywords,
 * so emitting `type: "string"` beside an `anyOf` carrying an array branch makes
 * the array branch unsatisfiable - the model would be shown a union it can never
 * validly fill. The two variants are split so that mistake cannot be typed.
 */
export interface JsonSchemaUnionProperty extends JsonSchemaPropertyShape {
  type?: never;
  anyOf: JsonSchemaProperty[];
}

export type JsonSchemaProperty = JsonSchemaTypedProperty | JsonSchemaUnionProperty;

export interface JsonSchema {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  /** Top-level strictness flag. Per-provider projection sets this defensively. */
  additionalProperties?: boolean;
}

// ── Tool call (from engine to dispatcher) ────────────────────────

export interface ToolCallRequest {
  /** Tool name - matches ToolDef.name */
  name: string;
  /** Parsed arguments from LLM */
  args: Record<string, unknown>;
  /** Tool call ID from provider - must be preserved for round-trip */
  toolCallId: string;
}

// ── Tool result (from handler back to engine) ────────────────────

/**
 * A refusal cause a caller can act on programmatically. Closed union: a new
 * variant is a deliberate contract change with its own producer and consumers.
 */
export type ToolFailure =
  | {
    readonly kind: "configuration_unavailable";
    /** Env variable NAMES that must be set. Never values. */
    readonly env: readonly string[];
  }
  | {
    /**
     * An AUDITED parallel-safe read (`tools/parallel-safe-reads.ts`) ran past
     * its read timeout and was abandoned. Only ever set on a read, so nothing
     * changed; no other action kind is wrapped in a timeout.
     */
    readonly kind: "tool_timeout";
    readonly timeoutMs: number;
  };

/**
 * The quote-time spendability facts, as the tool vocabulary states them.
 *
 * Typed structurally rather than by importing the protocol module: `types.ts`
 * is the tool vocabulary and must not depend on one protocol family's
 * implementation. The producing module's `SpendabilityPreview`
 * (`protocols/quote-authority/spendability-contract.ts`) is assignable to this,
 * and the compiler checks that at the assignment - so the two cannot drift
 * without a build failure.
 *
 * QUOTE-TIME ONLY. It states what a chain read said when the quote was taken;
 * the authoritative debit check belongs to the pre-sign window, and the
 * rendered card line says so in words.
 */
export interface ToolSpendabilityPreview {
  readonly cardVersion: string;
  readonly source: ToolSpendabilityLeg;
  readonly native: ToolSpendabilityLeg;
  /**
   * The transactions the quote's binding will ENFORCE, when the venue sealed a
   * plan (WP2-B). Structural for the same reason as the rest of this shape, and
   * OPTIONAL because a venue with no EVM leg plan (Solana) seals none.
   */
  readonly debitPlan?: ToolDebitPlan;
}

/**
 * The bound transaction set of a quote, as the tool vocabulary states it.
 *
 * The producing module's `BoundDebitPlan`
 * (`protocols/quote-authority/debit-plan.ts`) is assignable to this and the
 * compiler checks that at the assignment. Gas UNITS are absent by design: they
 * are an execute-time fact (2.07x measured block-to-block drift), so what is
 * bound is the ROLE set, the per-gas ceilings and the reserve's identity.
 */
export interface ToolDebitPlan {
  readonly legs: readonly {
    readonly role: "allowance_reset" | "allowance" | "permit2_allowance" | "swap" | "swap_fee";
    readonly feeCap: ToolLegFeeCap;
    /**
     * How the leg's gas units were reached: `measured` from a live estimate of
     * that exact call, `conservative` from the venue's own quoter plus headroom
     * when the call could not be simulated yet. A leg with NEITHER cannot reach
     * a bound plan - the quote that would have carried one is not executable.
     */
    readonly pricing: "measured" | "conservative";
  }[];
  readonly reserve: {
    readonly kind: "zero_value_self_transfer";
    readonly feeCap: ToolLegFeeCap;
  };
}

/** A per-gas ceiling in exact base-10 wei strings, never a float (rule 90). */
export type ToolLegFeeCap =
  | {
      readonly mode: "eip1559";
      readonly maxFeePerGasWei: string;
      readonly maxPriorityFeePerGasWei: string;
    }
  | { readonly mode: "legacy"; readonly gasPriceWei: string };

/** One asset's side of {@link ToolSpendabilityPreview}. */
export interface ToolSpendabilityLeg {
  readonly asset: {
    readonly chainId: number;
    readonly address: string;
    readonly symbol: string | null;
  };
  readonly wallet: string;
  readonly blockTag: "pending" | "latest";
  readonly observedAt: string;
  readonly required: ToolSpendabilityAmount;
  readonly current: ToolSpendabilityAmount;
}

/** An atomic amount travelling with what is needed to read it (rule 90). */
export interface ToolSpendabilityAmount {
  readonly raw: string;
  readonly human: string | null;
  readonly decimals: number | null;
  readonly symbol: string | null;
}

/**
 * The human form a parked call waits on. The turn loop parks every kind the
 * same way (no result recorded, rest of the batch not dispatched); `kind`
 * decides only which form is announced to the user after the park commits.
 */
export type PendingUserForm =
  | {
      readonly kind: "launch";
      /** The `token_launch_intents` row in `awaiting_user_form`. */
      readonly intentId: string;
    }
  | {
      readonly kind: "ask_user";
      /** The `ask_user_requests` row in `pending`. */
      readonly requestId: string;
    };

export interface ToolResult {
  /** Whether the tool executed successfully */
  success: boolean;
  /** Output text to show to LLM */
  output: string;
  /** Structured data (optional - for trade capture, UI enrichment) */
  data?: Record<string, unknown>;
  /** If true, tool queued for approval instead of executing */
  pendingApproval?: boolean;
  /**
   * TYPED reason a refusal happened, when the refusal has a machine-readable
   * remedy. Additive and OPTIONAL: `output` stays the authority for a human and
   * for the model, and every existing consumer that reads only `success` /
   * `output` is unaffected.
   *
   * `configuration_unavailable` is set at the ONE place the protocol runtime
   * already refuses a call because a REQUIRED env variable is unset
   * (`protocols/runtime.ts`, the `manifest.requiresEnv` gate). `env` carries the
   * variable NAMES only - a name is configuration, a value is a secret (rule
   * 07). It is never set for an OPTIONAL provider key (a Relay call with no key
   * still runs), and never for a handler-level provider error: those keep their
   * own cause.
   *
   * It exists because a dynamic internal alias can route to a manifest the
   * CALLER could not resolve statically - `SwapQuote` on Solana routes to a
   * Jupiter manifest that requires `JUPITER_API_KEY`, while the alias itself
   * declares no `requiresEnv`. The Studio MCP executor normalizes its own
   * pre-dispatch hint layer and this runtime field into one typed outcome.
   */
  failure?: ToolFailure;
  /**
   * Set by a handler that PARKED the turn on a human form instead of producing
   * an answer (§C3b - a launch request-form tool). Sibling of
   * `pendingApproval` and handled the same way by the tool batch: the call is
   * recorded WITHOUT a result, the rest of the batch is not dispatched, and the
   * ONE result is appended later by the resume that observes the human's answer.
   *
   * A handler that sets this MUST have made the wait durable first (the
   * `awaiting_user_form` intent row), because the transcript deliberately does
   * not carry "waiting" as a state. `kind` says which form is open, and the
   * id beside it names the row the resume answers.
   */
  pendingUserForm?: PendingUserForm;
  /**
   * Desktop-only handoff produced by an environment-fixed Lighter onboarding
   * shortcut after live status proves that the selected wallet has no Vex
   * trading key for that environment.
   *
   * This is deliberately separate from `data`: it is an engine command, not a
   * model-visible readiness fact. The agent turn records the status result,
   * stops without another inference round, and asks the desktop shell to open
   * its existing deterministic deposit -> key -> fee setup dialog. It carries
   * no credential material and grants no approval.
   */
  lighterSetupHandoff?: {
    readonly environment: "core" | "rhc";
  };
  /**
   * What an approval for this call would be BOUND TO, rebuilt from the durable
   * intent row by the handler that is asking for it (stage A4b, spec item 2).
   *
   * Set ONLY by the generic signing confirm handlers, ONLY on a
   * `pendingApproval` return, and ONLY from the strictly parsed durable row -
   * never from a caller parameter and never from an in-memory prepare result,
   * which a manual agent call or an MCP client would not have. Both enqueue
   * paths fold it into the canonical approval request digest, so the approval is
   * bound to the exact proposal a human read rather than to a pair of
   * identifiers, and the card carries the decoded preview and the INTENT's own
   * expiry instead of the enqueue path's default TTL.
   *
   * Typed structurally rather than by importing the wallet module's interface:
   * `types.ts` is the tool vocabulary and must not depend on one tool family's
   * implementation. The producing module's `PreparedApprovalBinding` is
   * assignable to it, and the compiler checks that at the assignment.
   */
  preparedApprovalBinding?: {
    readonly preview: {
      readonly label: string;
      /** The approval card's scalar vocabulary, identical to `WalletIntentPreview`'s. */
      readonly criticalArgs: Record<string, string | number | boolean | null>;
    };
    readonly intentExpiresAt: string;
    readonly proposalDigest: string;
    readonly proposalDigestVersion: string;
    readonly resource: { readonly table: string; readonly intentId: string };
  };
  /**
   * PRIVATE handoff from a swap QUOTE handler to the prequote recorder: the
   * execution snapshot the recorder persists and the eligibility that decides
   * whether the resulting prequote may authorize an execute at all.
   *
   * Deliberately NOT `data`: `ok()` serializes `data` into `output`, so a
   * snapshot placed there would enter model context, where it is both useless
   * to the model and forgeable back into a later call. This channel is written
   * by the handler, read by `recordPrequoteFromQuote`, and read by nothing
   * else.
   *
   * Set on FAILURE results too. A quote that refuses on provider shape must
   * still write a superseding ineligible row, or an older priced quote for the
   * same identity stays claimable - which is the exact hole a success-only
   * recorder leaves. `ineligibleIdentity` carries what the recorder needs when
   * there is no successful quote payload to extract from.
   *
   * Typed structurally rather than by importing the protocol module:
   * `types.ts` is the tool vocabulary and must not depend on one protocol
   * family's implementation. The producing module's typed value is assignable,
   * and the compiler checks that at the assignment.
   */
  quoteAuthority?: {
    readonly eligibilityKind: string;
    /** The stored route snapshot, or `null` when this quote authorizes nothing. */
    readonly routeSnapshot: Record<string, unknown> | null;
    readonly ineligibleIdentity?: {
      readonly chainId: number;
      readonly tokenIn: string;
      readonly tokenOut: string;
      readonly amount: string;
      readonly slippageBps: number | null;
      readonly safetyVerdict: "pass" | "fail" | "unknown";
      readonly safetyDetail: Record<string, unknown>;
    };
    /**
     * The quote-time spendability facts, when the venue measured them: what the
     * swap debits from the source asset and from native, against what the
     * wallet actually held. The recorder validates this and persists it in the
     * row's bounded `safety_detail`, from which the execute-time gate restores
     * it for the approval card.
     *
     * Present only on an `executable` quote: an ineligible one carries its
     * facts inside its own eligibility member and has no card to render.
     */
    readonly spendability?: ToolSpendabilityPreview;
  };
  /** Engine signal - structured command from tool to engine (e.g. stop_mission) */
  engineSignal?: EngineSignal;
  /**
   * Wall-clock milliseconds the dispatch took, stamped by `dispatchTool` on
   * both the success and the handler-thrown return path. Covers routing plus
   * handler execution INCLUDING any retries the handler performs internally.
   *
   * ABSENT (never `0`) whenever nothing executed: the pressure-band and
   * plan-acceptance early denies, and every synthetic result the engine
   * fabricates itself (compact-drained batch entries, auto-rejected
   * approvals, calls that were never dispatched). A `0` would be rendered by
   * the app as "took 0 ms", which would be a lie.
   *
   * An approval-resumed dispatch measures the POST-approval run only - the
   * clock lives inside `dispatchTool`, so the time an intent spent waiting on
   * the user is deliberately not counted.
   */
  durationMs?: number;
  /**
   * Action taxonomy stamp - what kind of action this dispatch actually performed
   * (see `./taxonomy.ts`). Stamped by:
   *  - `dispatchTool` as a fallback from `getActionKind(toolName)` for internal
   *    tools when the handler did not set it,
   *  - `executeProtocolTool` from the TARGET protocol manifest (NOT from the
   *    `execute_tool` envelope's own classification), on every known-manifest
   *    return path (approval-pending, pressure-denied, param-invalid, success,
   *    handler-thrown failure). Unknown protocol tool returns omit the field.
   *
   * Policy / approval / audit layers (puzzle 5 phase 2+) consume this field
   * to classify what actually happened, regardless of which wrapper was called.
   * Kept top-level rather than nested under `data` because `data` is handler
   * payload (trade capture, UI enrichment) and should not be polluted with
   * policy metadata (Codex review, puzzle 5/1A, 2026-05-23).
   */
  actionKind?: ActionKind;
  /**
   * F12: the approval card for a call to one of the user's own MCP tools. Set
   * ONLY by `tools/user-mcp/route.ts`, from validated arguments, never from
   * model text: the server, the tool, and the exact arguments that will be
   * sent. The allow-listed preview would drop almost all of them, and a card
   * must show what leaves.
   */
  externalToolPreview?: {
    readonly server: string;
    readonly tool: string;
    readonly argumentsJson: string;
  };
  /**
   * The approval card for a change to the user's profile. Set ONLY by the
   * `Profile` tool handler, and only from values that passed
   * `parseDisplayName` / `parseTimezone` (`profile/rules.ts`), never from the
   * raw arguments. An absent key is a field the call leaves alone; a null
   * `timezone` means "follow this device's zone".
   */
  profileChangePreview?: {
    readonly displayName?: string;
    readonly timezone?: string | null;
  };
  /**
   * Stage-7 prequote-gate binding. Set ONLY by `executeProtocolTool` when the
   * execute-time prequote gate ALLOWS a swap execute and the call still needs
   * restricted-mode approval - it carries the matched prequote's safety
   * `verdict` (`pass` or `unknown`; a `fail` blocks at the gate and never
   * reaches here) onto the `pendingApproval` result. The turn-loop passes this
   * TYPED field into `buildIntentPreview` so the human sees the safety verdict
   * (especially `unknown` → "UNVERIFIED") in the approval preview before
   * approving. It is NOT sourced from raw tool args, so the renderer preview's
   * allow-listed `criticalArgs` can never be spoofed by the LLM (Stage 7 R5,
   * Codex guardrail #3).
   *
   * `fotTax` (Stage 9 safety doctrine) carries the MAX fee-on-transfer tax
   * (percent) across the matched prequote's EVM legs when any leg is a
   * fee-on-transfer token. Because FoT is no longer a verdict `fail` (only a
   * CONFIRMED honeypot blocks), a restricted human would otherwise see "safety:
   * pass" and miss a high tax - so the gate threads this through the same TYPED
   * channel (never raw args) for the preview to disclose. Bounded number,
   * EVM-only, omitted when there is no fee-on-transfer leg.
   */
  prequote?: {
    /**
     * REQUIRED (reverted in card B3 - Codex batch-5 blocker on B1's
     * required→optional widening): every caller that sets `prequote` has a
     * matched swap/bridge safety verdict. `solana.lend.borrowOperate` has NO
     * matched swap/bridge prequote at all (it is not a swap-gated tool), so
     * its LTV/health disclosure rides its OWN top-level `riskPreview` sibling
     * field below instead of living inside `prequote` - see `runtime/gates.ts`'s
     * `evaluateRiskPreview`.
     */
    readonly verdict: SafetyVerdict;
    readonly fotTax?: number;
    /**
     * Pendle term-lock (Wave 5) - the maturity date of a PT being bought. Sourced
     * from the matched prequote's persisted `safetyDetail` (NOT raw args), it
     * rides this typed channel into `buildIntentPreview`, which renders the FIXED
     * "funds locked until <date>" warning so a restricted human sees the lock
     * before approving. Unspoofable by construction (never read from args).
     */
    readonly termLock?: { readonly maturityIso: string };
    /**
     * The APPROVED QUOTE this proposal is bound to, for the approval card: the
     * quoted output and the floor the fill may not go below (both in the output
     * token's human units), the tolerance, the snapshot digest and the row's
     * expiry. Read from the matched prequote's stored snapshot, never from raw
     * args, so a card cannot state a floor the store does not hold.
     *
     * Typed structurally: `types.ts` is the tool vocabulary and must not depend
     * on one protocol family's implementation. The producing module's
     * `QuoteBindingPreview` is assignable, and the compiler checks that at the
     * assignment.
     */
    readonly quoteBinding?: {
      /** The venue's own card-line version tag, rendered first on the line. */
      readonly cardVersion: string;
      readonly snapshotId: string;
      readonly digest: string;
      readonly approvedAmountOutHuman: string;
      readonly approvedMinOutHuman: string;
      readonly approvedMinOutRaw: string;
      readonly tokenOutSymbol: string;
      readonly effectiveSlippageBps: number;
      readonly expiresAt: string;
    };
    /**
     * Jupiter fee-bearing swap disclosure (W5 design §6 R4) - the 25bps fee,
     * fee mint + treasury ATA, ATA rent (if the account does not yet exist),
     * tip, and priority-fee strategy for a `solana.swap.execute`. Sourced from
     * the matched prequote's persisted `safetyDetail` (NOT raw args), it rides
     * this typed channel into `buildIntentPreview` so a restricted human sees
     * the full economic disclosure before approving.
     */
    readonly feePreview?: JupiterFeePreview;
    /**
     * The Vex fee statement the matched quote made: charged or skipped, the
     * exact atomic amount, the token that pays it, the treasury that receives
     * it, and whether it is taken inside the transaction or as a separate
     * transfer afterwards.
     *
     * It rides this typed channel because the alternative - the one this field
     * replaces - was recomputing the fee from the tool ARGUMENTS at render
     * time, which produced a number the executor did not charge and which no
     * revalidation could catch (both sides recomputed the same wrong figure).
     * Sourced from the matched prequote's persisted `safetyDetail`, never from
     * args, so the model cannot state a rate, an amount or a receiver.
     *
     * Named beside its five siblings rather than behind a facade: it is one
     * more typed projection of the SAME matched row they are, and splitting the
     * tool vocabulary by line count would put one row's disclosure in two files.
     */
    readonly vexFee?: VexFeePreview;
    /**
     * Bridge asset facts read at the pre-approval gate. EVM ERC-20 symbol and
     * decimals come from the contract; native identity comes from the chain
     * registry. Solana is explicitly marked as outside the EVM contract-read
     * lane rather than guessed.
     */
    readonly bridgeTokenPreview?: {
      readonly source: {
        readonly family: "eip155" | "solana";
        readonly kind: "erc20" | "native" | "solana" | "metadata_unavailable";
        readonly chainId: number;
        readonly tokenAddress: string;
        readonly symbol: string | null;
        readonly decimals: number | null;
        readonly metadataSource: string;
        readonly symbolSanitized: boolean;
        readonly metadataErrorCode?: "contract_metadata_unavailable" | "native_registry_metadata_unavailable";
        readonly metadataErrorMessage?: string;
      };
      readonly destination: {
        readonly family: "eip155" | "solana";
        readonly kind: "erc20" | "native" | "solana" | "metadata_unavailable";
        readonly chainId: number;
        readonly tokenAddress: string;
        readonly symbol: string | null;
        readonly decimals: number | null;
        readonly metadataSource: string;
        readonly symbolSanitized: boolean;
        readonly metadataErrorCode?: "contract_metadata_unavailable" | "native_registry_metadata_unavailable";
        readonly metadataErrorMessage?: string;
      };
      readonly amountRaw: string;
      readonly amountHuman: string | null;
      /**
       * The DERIVED destination wallet the bridge identity bound: the selected
       * wallet of the destination family, never a `recipient` parameter (both
       * bridge aliases reject that name). Attached by the prequote gate.
       */
      readonly recipient?: {
        readonly family: "eip155" | "solana";
        readonly address: string;
      };
    };
    /**
     * What the wallet could pay when the matched quote was taken: the source
     * principal and the total native debit against the balances read at that
     * moment. Restored from the matched prequote's persisted `safetyDetail`
     * (NEVER from raw args), so the Required / Current figures on the card are
     * the store's figures and the model cannot state different ones.
     *
     * The rendered line labels itself as a quote-time observation. Sign-time
     * code must never treat it as authority - the authoritative read lives in
     * the pre-sign window.
     */
    readonly spendability?: ToolSpendabilityPreview;
  };
  /**
   * Jupiter Lend Borrow LTV/health disclosure (Agent Scan Phase 3 Batch 5,
   * card B1 owner decision: "Approval preview MUST show LTV/health risk
   * semantics before approval") for a `solana.lend.borrowOperate` call. A
   * SIBLING of `prequote` (card B3 - `solana.lend.borrowOperate` has no
   * matched swap/bridge verdict, so `prequote.verdict` stays required for
   * every OTHER caller instead of being widened to accommodate this one).
   * Computed fresh (never persisted) by `runtime/gates.ts`'s
   * `evaluateRiskPreview`, sourced from a live vault/position/price read -
   * NOT from raw args - so it rides this unspoofable typed channel into
   * `buildIntentPreview`.
   */
  riskPreview?: LendBorrowRiskPreview;
  /**
   * WHICH PREQUOTE ROW the prequote gate allowed on, and a digest of what that
   * row disclosed to the approval card.
   *
   * A SIBLING of `prequote` rather than a member of it, for two reasons. It is
   * a fact about the APPROVAL - it is stored in the approval envelope and read
   * back on resume - not a line on the card; and it must be recorded for every
   * gated execute, including a lane whose card carries no verdict-bearing
   * `prequote` block.
   *
   * Set ONLY by `executeProtocolTool` from the gate's own matched row, never
   * from raw args, and never rendered to the model. Typed structurally so the
   * tool vocabulary does not depend on one protocol family's implementation;
   * the producing module's typed value is assignable, and the compiler checks
   * that at the assignment.
   */
  prequoteAuthority?: {
    readonly v: string;
    readonly prequoteId: string;
    readonly disclosureDigest: string;
  };
  /**
   * Trusted one-step handoff from a successful non-mutating prepare tool to
   * its mutating execution tool. The turn loop validates the source→target
   * pair and canonicalizes the args through the registry before dispatch.
   * This is handler-authored data; it is never populated from model output.
   */
  preparedActionFollowUp?: PreparedActionFollowUp;
}

export type ApprovalPreviewScalar = string | number | boolean | null;

export interface PreparedActionFollowUp {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  /** Earliest expiry of the prepared action, carried into approval TTL. */
  readonly expiresAt: string;
  /** Trusted, renderer-safe preview sourced from validated prepared state. */
  readonly approvalPreview: {
    readonly toolName: string;
    readonly namespace?: string;
    readonly criticalArgs: Record<string, ApprovalPreviewScalar>;
  };
}

/**
 * Structured signal from an internal tool to the engine runtime.
 *
 * - stop_mission: parent mission stop (business stop reason)
 * - defer_until: the agent wants to sleep until a wake time (LoopDefer)
 * - compact_committed: a compaction archived the conversation prefix, updated
 *   the rolling summary, and enqueued a Track 2 chunking job (PR2). Turn-loop
 *   drains remaining tool calls in the batch with `batch_aborted_by_compact`,
 *   reloads live messages, merges operator interrupts, updates
 *   `mission_runs.last_checkpoint_at`, and injects a deterministic resume
 *   packet for `POST_COMPACT_BRIDGE_CYCLES` subsequent turns.
 * - plan_pause: a `PlanWrite` in an ACTIVE mission run created/changed a plan
 *   that is not user-accepted. Turn-loop maps it to a `plan_acceptance_pause`
 *   tool-batch outcome → flips the run to `paused_plan_acceptance` (stop reason
 *   `plan_acceptance_required`); once accepted the run resumes via `plan.accept`
 *   or any control resume path, never a user chat message. Uses the existing
 *   `reason`/`summary`; the run is identified by session/missionRunId so no
 *   extra payload is needed.
 */
export interface EngineSignal {
  type:
    | "stop_mission"
    | "defer_until"
    | "compact_committed"
    | "plan_pause";
  reason: string;
  summary: string;
  evidence?: Record<string, unknown>;
  /** For defer_until: ISO8601 timestamp when the wake executor should resume the session. */
  dueAt?: string;
  /** For compact_committed: the freshly-bumped sessions.checkpoint_generation value. */
  generation?: number;
  /** For compact_committed: the compact_job id enqueued for Track 2 chunking, or null on cooldown noop. */
  jobId?: number | null;
}

// ── OpenAI-compatible tool format (for inference providers) ──────

export interface OpenAITool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: JsonSchema;
  };
}

/** Convert ToolDef[] to OpenAI tools format for inference API */
export function toOpenAITools(tools: readonly ToolDef[]): OpenAITool[] {
  return tools.map(t => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}
