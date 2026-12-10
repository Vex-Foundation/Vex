/**
 * The audit row for an approval decision (migration 191), written in the
 * decision's own transaction, after its queue and intent writes.
 *
 * Record only. `recordAuditEvent` runs under a savepoint and never throws,
 * so this cannot fail, repeat or change the decision: the decision commits
 * or rolls back exactly as it would without it. It records the decision and
 * what it was for (the tool's name), nothing from the request itself: no
 * amounts, addresses or arguments, and never the user's typed reason.
 */

import type { ClientBase } from "pg";
import { recordAuditEvent, type AuditActor } from "../../../../db/repos/audit-events.js";
import type { IntentSnapshotRow } from "./types.js";

export type ApprovalAuditDecision = "approved" | "rejected" | "expired";

/** The tool the approval was for: an `execute_tool` call's tool id, else the command. */
function toolNameOf(row: IntentSnapshotRow): string | undefined {
  const call = row.queue_tool_call;
  const args = call["args"];
  if (call["command"] === "execute_tool" && typeof args === "object" && args !== null && !Array.isArray(args)) {
    const toolId: unknown = (args as Record<string, unknown>)["toolId"];
    if (typeof toolId === "string" && toolId.length > 0) return toolId;
  }
  const command = call["command"];
  return typeof command === "string" && command.length > 0 ? command : undefined;
}

export async function recordApprovalDecisionInTx(
  client: ClientBase,
  row: IntentSnapshotRow,
  decision: ApprovalAuditDecision,
  actor: AuditActor,
  reason?: "policy_drift",
): Promise<void> {
  const kind = toolNameOf(row);
  await recordAuditEvent(
    {
      entityType: "approval",
      entityId: row.approval_id,
      action: decision,
      from: "pending",
      to: decision,
      actor,
      details: {
        ...(kind === undefined ? {} : { kind }),
        ...(reason === undefined ? {} : { reason }),
      },
      // One decision per approval, ever: a replayed write is a no-op.
      idempotencyKey: `approval:${row.approval_id}`,
    },
    { tx: client },
  );
}
