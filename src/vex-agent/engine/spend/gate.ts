/**
 * The wiring helpers every Full-access auto-execute point uses to ask the
 * spending-limits guard and to settle what it reserved.
 *
 * WHO IS COVERED. Only a dispatch in Full access that is not resuming an
 * approved card. Restricted never reaches the guard: its own gate already
 * asks for every money action, and nothing here changes it.
 *
 * SETTLEMENT. A reservation the guard makes is settled exactly once:
 * `committed` when the action succeeded or left something on chain (a hash, a
 * signature, an explorer reference), `released` when it failed with nothing
 * sent, was refused, or threw. {@link runWithSpendReservation} does it in a
 * `finally`, so a throw cannot strand a reservation; a crash before the
 * settle leaves the row `reserved`, which still counts until it expires.
 */

import logger from "@utils/logger.js";
import type { ToolResult } from "@vex-agent/tools/types.js";
import {
  admitAutonomousSpendPriced,
  settleSpend,
  type SpendActor,
  type SpendAskDecision,
  type SpendAssessment,
  type SpendDecision,
} from "./index.js";

/** The fields of a tool context the guard reads. Both tool contexts satisfy it. */
export interface SpendGateContext {
  readonly sessionId?: string | null;
  readonly sessionPermission: "restricted" | "full";
  readonly approved: boolean;
  readonly missionRunId?: string | null;
  readonly studioProjectId?: string | null;
}

/**
 * The mutable slot an internal dispatch carries so a handler that admits a
 * spend can hand its reservation back to the dispatcher that settles it.
 */
export interface SpendReservationSlot {
  reservationId: string | null;
}

/** True when this dispatch is one the spending limits cover at all. */
export function isAutonomousFullAccessDispatch(context: SpendGateContext): boolean {
  return context.sessionPermission === "full" && context.approved !== true;
}

export function spendActorOf(context: SpendGateContext): SpendActor {
  const sessionId = (context.sessionId ?? "").trim();
  const projectId = (context.studioProjectId ?? "").trim();
  return {
    // The ledger names who spent; a dispatch with no session still spends.
    sessionId: sessionId.length > 0 ? sessionId : projectId.length > 0 ? `project:${projectId}` : "no-session",
    missionRunId: (context.missionRunId ?? "").trim() || null,
    projectId: projectId.length > 0 ? projectId : null,
  };
}

export interface SpendGateInput {
  readonly toolName: string;
  readonly actionKind: string;
  /** Known risk-reducing before any read (contract rule 4). Never counted. */
  readonly riskReducing: boolean;
  /**
   * Called only when a limit or Pause all is on: the USD estimate, and
   * whether the prepared action turned out to be risk-reducing. A null price
   * or a throw is unpriced.
   */
  readonly assess: () => Promise<SpendAssessment>;
}

/** Ask the guard for one dispatch. Restricted and approved resumes are `not_covered`. */
export async function gateAutonomousSpend(
  context: SpendGateContext,
  input: SpendGateInput,
): Promise<SpendDecision> {
  return admitAutonomousSpendPriced({
    actor: spendActorOf(context),
    permission: context.sessionPermission,
    approved: context.approved === true,
    toolName: input.toolName,
    actionKind: input.actionKind,
    riskReducing: input.riskReducing,
    assess: input.assess,
  });
}

/**
 * The tool result for an `ask`: the same `pendingApproval: true` shape
 * Restricted returns, so the turn loop raises a normal card and a mission
 * pauses on it. `extra` carries the gate's own card fields (an action kind, a
 * prepared binding, a prequote disclosure) exactly as its Restricted branch
 * would.
 */
export function spendAskResult(
  decision: SpendAskDecision,
  extra: Omit<ToolResult, "success" | "output" | "pendingApproval"> = {},
): ToolResult {
  return {
    ...extra,
    success: false,
    output: `${decision.sentence} Nothing was signed and no funds moved.`,
    pendingApproval: true,
  };
}

const ON_CHAIN_EVIDENCE_KEYS = [
  "txHash",
  "transactionHash",
  "signature",
  "txSignature",
  "signerTxHash",
  "submittedTxHash",
] as const;

/**
 * Whether a finished action spent. Success always counts. A failure counts
 * too when it left on-chain evidence, because a broadcast that failed or is
 * still pending may have moved funds, and counting it is the safe direction.
 */
export function spendOutcomeOf(result: ToolResult): "committed" | "released" {
  if (result.success === true) return "committed";
  const data = result.data;
  if (data !== undefined && data !== null && typeof data === "object") {
    const refs = (data as Record<string, unknown>)._explorerRefs;
    if (Array.isArray(refs) && refs.length > 0) return "committed";
    for (const key of ON_CHAIN_EVIDENCE_KEYS) {
      const value = (data as Record<string, unknown>)[key];
      if (typeof value === "string" && value.trim().length > 0) return "committed";
    }
  }
  return "released";
}

/**
 * Run `fn` and settle `reservationId` from its result: in a `finally`, so a
 * throw releases. A null reservation runs `fn` untouched.
 */
export async function runWithSpendReservation(
  reservationId: string | null,
  fn: () => Promise<ToolResult>,
): Promise<ToolResult> {
  if (reservationId === null) return fn();
  let outcome: "committed" | "released" = "released";
  try {
    const result = await fn();
    outcome = spendOutcomeOf(result);
    return result;
  } finally {
    await settleSpend(reservationId, outcome);
  }
}

/**
 * Run `fn` with a fresh slot a handler may fill, then settle whatever it
 * reserved from the result. Used by the internal dispatcher around the
 * handlers that price their own prepared intent.
 */
export async function runWithSpendSlot(
  fn: (slot: SpendReservationSlot) => Promise<ToolResult>,
): Promise<ToolResult> {
  const slot: SpendReservationSlot = { reservationId: null };
  let outcome: "committed" | "released" = "released";
  try {
    const result = await fn(slot);
    outcome = spendOutcomeOf(result);
    return result;
  } finally {
    if (slot.reservationId !== null) await settleSpend(slot.reservationId, outcome);
  }
}

/**
 * The handler side of {@link runWithSpendSlot}: ask the guard, and on `allow`
 * hand the reservation to the slot. With no slot (a direct call outside the
 * dispatcher) the reservation stays `reserved`: nothing can settle it, so it
 * counts until it expires 24 hours later, which only tightens.
 */
export async function gateIntoSlot(
  context: SpendGateContext,
  slot: SpendReservationSlot | undefined,
  input: SpendGateInput,
): Promise<SpendDecision> {
  const decision = await gateAutonomousSpend(context, input);
  if (decision.kind === "allow") {
    if (slot === undefined) {
      logger.warn("spend.reservation.no_settle_path", { toolName: input.toolName });
    } else {
      slot.reservationId = decision.reservationId;
    }
  }
  return decision;
}
