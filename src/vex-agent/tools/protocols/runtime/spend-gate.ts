/**
 * The spending-limits gate for every protocol tool (contract
 * `vex-app/docs/SPEND_LIMITS.md`). Runs in `executeProtocolTool` right after
 * Restricted's approval gate, which it never replaces: a Restricted dispatch
 * is decided there and never reaches the guard.
 *
 * Covers in-app chats, Full-access missions, the prepared follow-ups the turn
 * loop dispatches, and Studio MCP Full-access projects, because all of them
 * reach the handler through `executeProtocolTool`.
 *
 *  - `not_covered` / `allow`: proceed. An `allow` carries a reservation the
 *    caller settles from the handler's result.
 *  - `ask`: the same pending card Restricted raises, with the guard's sentence.
 *  - a launch over a limit is refused instead: it has no card path.
 */

import { launchRefusedSentence } from "@vex-agent/engine/spend/sentences.js";
import { gateAutonomousSpend, isAutonomousFullAccessDispatch } from "@vex-agent/engine/spend/gate.js";
import logger from "@utils/logger.js";
import type { ToolResult } from "../../types.js";
import type { ProtocolExecutionContext, ProtocolToolManifest } from "../types.js";
import { isPreviewExecution } from "../capture-validator.js";
import { buildProtocolPendingApproval, type ProtocolApprovalDisclosures } from "./gates.js";
import { protocolSpendPolicy } from "./spend-policy.js";

export type ProtocolSpendGateOutcome =
  | { readonly kind: "proceed"; readonly reservationId: string | null }
  | { readonly kind: "return"; readonly result: ToolResult };

const PROCEED: ProtocolSpendGateOutcome = { kind: "proceed", reservationId: null };

export async function evaluateSpendGate(
  manifest: ProtocolToolManifest,
  request: { readonly toolId: string },
  params: Record<string, unknown>,
  context: ProtocolExecutionContext,
  disclosures: ProtocolApprovalDisclosures,
): Promise<ProtocolSpendGateOutcome> {
  if (
    !manifest.mutating
    || manifest.actionKind === "local_write"
    || !isAutonomousFullAccessDispatch(context)
    // ONLY a declared preview skips: `isPreviewExecution` is true only for a
    // tool whose contract declares `previewSupport`, the same predicate that
    // lets Restricted skip its card. A `dryRun` anywhere else is refused by
    // the runtime before this, and a handler-owned `simulateOnly` is gated
    // like the action it rehearses (Restricted cards it too); its proven
    // no-signing result releases the reservation (`spendOutcomeOf`).
    || isPreviewExecution(request.toolId, params)
  ) {
    return PROCEED;
  }
  const policy = protocolSpendPolicy(request.toolId);
  if (policy.kind === "exempt") return PROCEED;

  const decision = await gateAutonomousSpend(context, {
    toolName: request.toolId,
    actionKind: manifest.actionKind,
    riskReducing: false,
    assess: () => policy.assess(params, context, { bridgeTokenPreview: disclosures.prequoteBridgeTokenPreview }),
  });
  if (decision.kind === "not_covered") return PROCEED;
  if (decision.kind === "allow") return { kind: "proceed", reservationId: decision.reservationId };

  logger.info("protocol.execute.spend_limit_ask", {
    toolId: request.toolId,
    reason: decision.reason,
    launch: policy.kind === "launch",
  });
  if (policy.kind === "launch") {
    return {
      kind: "return",
      result: { success: false, output: `${launchRefusedSentence(decision.sentence)} Nothing was signed.` },
    };
  }
  return {
    kind: "return",
    result: buildProtocolPendingApproval(
      `${decision.sentence} Nothing was signed and no funds moved.`,
      disclosures,
    ),
  };
}
