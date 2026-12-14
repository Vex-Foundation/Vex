/**
 * The wiring helpers every Full-access auto-execute point uses to ask the
 * spending-limits guard and to settle what it reserved.
 *
 * WHO IS COVERED. Only a dispatch in Full access that is not resuming an
 * approved card. Restricted never reaches the guard: its own gate already
 * asks for every money action, and nothing here changes it.
 *
 * SETTLEMENT. A reservation the guard makes is settled exactly once, and the
 * DEFAULT IS `committed`. It is `released` only on positive proof that nothing
 * was signed or broadcast ({@link spendOutcomeOf}); a failure, an unknown
 * outcome and a throw all count, because a money path can fail or throw AFTER
 * it broadcast (a read-back error, a Stop during a post-deposit poll, a
 * database write after the send). Counting an action that did not happen
 * only tightens the limit; releasing one that did would loosen it.
 * {@link runWithSpendReservation} settles in a `finally`; a crash before the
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
  "depositTxHash",
] as const;

/**
 * The structured statuses money handlers use for "refused before anything was
 * signed": the swap venues' and the Khalani deposit leg's `not_attempted`, and
 * the Solana staged broadcast's `rejected_before_broadcast`. Each is a
 * documented, handler-authored claim that the call spent nothing.
 */
const NOT_BROADCAST_STATUSES: ReadonlySet<string> = new Set(["not_attempted", "rejected_before_broadcast"]);

function nonEmptyString(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Whether `data` carries anything that was signed or broadcast, ANYWHERE in it:
 * the top level, `legs[]`, or any nested object or array (`results[]`,
 * `inTxHashes`, ...). A miss here releases a reservation, so the scan errs
 * toward finding evidence; it stops at a depth and node budget, and running
 * out of budget counts as evidence (fail toward "counted").
 */
export function hasOnChainEvidence(data: unknown): boolean {
  let budget = 2_000;
  const visit = (value: unknown, depth: number): boolean => {
    if (value === null || typeof value !== "object") return false;
    budget -= 1;
    if (budget < 0 || depth > 12) return true;
    if (Array.isArray(value)) return value.some((item) => visit(item, depth + 1));
    const record = value as Record<string, unknown>;
    const refs = record._explorerRefs;
    if (Array.isArray(refs) && refs.length > 0) return true;
    if (ON_CHAIN_EVIDENCE_KEYS.some((key) => nonEmptyString(record[key]))) return true;
    for (const key of ["inTxHashes", "txHashes", "signatures"]) {
      const list = record[key];
      if (Array.isArray(list) && list.some(nonEmptyString)) return true;
    }
    return Object.values(record).some((child) => visit(child, depth + 1));
  };
  return visit(data, 0);
}

/** What the caller knows about the call itself, beyond its result. */
export interface SpendSettlementProof {
  /**
   * The call ran a tool's OWN `simulateOnly` branch, which stops before any
   * signer is opened (`protocols/runtime/spend-policy.ts`,
   * `HANDLER_SIMULATION_TOOLS`). Set by the caller from the tool id and the
   * call's own params, never from the result.
   */
  readonly handlerSimulation?: boolean;
}

/**
 * Whether a finished action spent. `committed` unless the result PROVES
 * nothing was signed or broadcast, which it does in exactly these shapes,
 * each only when no hash, signature or explorer reference is anywhere in it:
 *
 *  - it raised a card (`pendingApproval: true`) instead of executing;
 *  - its `data.status` is a documented not-broadcast status
 *    ({@link NOT_BROADCAST_STATUSES});
 *  - the caller ran a handler-owned simulation ({@link SpendSettlementProof}).
 *
 * Success, any other failure, and a result with no data at all count.
 */
export function spendOutcomeOf(
  result: ToolResult,
  proof: SpendSettlementProof = {},
): "committed" | "released" {
  if (hasOnChainEvidence(result.data)) return "committed";
  if (result.pendingApproval === true) return "released";
  if (proof.handlerSimulation === true) return "released";
  const status = result.data?.status;
  if (result.success !== true && typeof status === "string" && NOT_BROADCAST_STATUSES.has(status)) {
    return "released";
  }
  return "committed";
}

/**
 * Run `fn` and settle `reservationId` from its result, in a `finally`. A
 * throw COMMITS: nothing here can prove the throw came before the signer was
 * reached. A null reservation runs `fn` untouched.
 */
export async function runWithSpendReservation(
  reservationId: string | null,
  fn: () => Promise<ToolResult>,
  proof: SpendSettlementProof = {},
): Promise<ToolResult> {
  if (reservationId === null) return fn();
  let outcome: "committed" | "released" = "committed";
  try {
    const result = await fn();
    outcome = spendOutcomeOf(result, proof);
    return result;
  } finally {
    await settleSpend(reservationId, outcome);
  }
}

/**
 * Run `fn` with a fresh slot a handler may fill, then settle whatever it
 * reserved from the result. Used by the internal dispatcher around the
 * handlers that price their own prepared intent. A throw COMMITS, as above.
 */
export async function runWithSpendSlot(
  fn: (slot: SpendReservationSlot) => Promise<ToolResult>,
): Promise<ToolResult> {
  const slot: SpendReservationSlot = { reservationId: null };
  let outcome: "committed" | "released" = "committed";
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
