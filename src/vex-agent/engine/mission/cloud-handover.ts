/**
 * Handing a stopped mission to VEX Cloud: the proof that it is quiet here,
 * and the row that keeps it so.
 *
 * `checkMissionQuiet` answers one question: can anything this mission did
 * still move money here, or is any outcome of it unproven? Every read is an
 * EXISTS or a count over the whole table, never a page of it. A read that
 * throws rejects, and the caller treats that as NOT proven.
 *
 * `recordMissionHandover` runs the proof and writes the blocking row in ONE
 * transaction under the session control lock. Run creation takes the same
 * lock (`commit-start.ts`, `recover-prepare.ts`) and then looks for the row,
 * and renewal locks the mission row this locks too. So either a new run or
 * draft was there first and the proof or the guard sees it, or the row was.
 *
 * Resting orders and open positions are no part of the proof: they are known,
 * they stay, and the user is told so. Nothing here cancels or closes them.
 */

import type { PoolClient } from "pg";
import { withTransaction } from "../../db/client.js";
import { getUnresolvedMoneyStateForSession } from "../../db/repos/approval-intents/money-state.js";
import {
  findBlockingHandover,
  insertSendingHandover,
  type NewHandover,
} from "../../db/repos/cloud-handovers.js";
import { getMissionForUpdate } from "../../db/repos/missions.js";
import { acquireSessionControlLock } from "../runtime/lease-and-status.js";
import { TERMINAL_RUN_STATUSES } from "../types.js";

export type NotQuietReason =
  /** A run is not over, or its state is not one we know. */
  | "run_active"
  /** Some runner still holds this session. */
  | "runner_busy"
  /** A wake would start work in this session by itself. */
  | "wake_pending"
  /** An approval waits for the user. */
  | "approval_waiting"
  /** An action was sent or signed and its outcome is not known. */
  | "money_unresolved"
  /** The same for an order or another action on Lighter. */
  | "lighter_unresolved";

export type MissionQuiet =
  | { readonly quiet: true; readonly missionRunId: string }
  | { readonly quiet: false; readonly reasons: readonly NotQuietReason[] };

/** Everything of this mission began at its first run: `$3`. */
const CHECKS: readonly (readonly [NotQuietReason, string])[] = [
  ["run_active", `SELECT 1 FROM mission_runs WHERE session_id = $1 AND NOT (status = ANY($2::text[]))`],
  ["runner_busy", `SELECT 1 FROM runner_leases WHERE session_id = $1 AND expires_at > NOW()`],
  ["wake_pending", `SELECT 1 FROM loop_wake_requests WHERE session_id = $1 AND status = 'pending'`],
  // Rows that carry no session cannot be tied to one: any of them since the
  // mission began may be this mission's, so it counts.
  [
    "money_unresolved",
    `SELECT 1 FROM protocol_executions
      WHERE session_id IS NULL AND execution_status = 'intent' AND created_at >= $3
     UNION ALL
     SELECT 1 FROM agent_activity WHERE session_id IS NULL AND status = 'pending' AND created_at >= $3
     UNION ALL
     SELECT 1 FROM evm_nonce_reservations
      WHERE status IN ('reserved', 'staged', 'accepted') AND created_at >= $3
     UNION ALL
     SELECT 1 FROM token_launch_intents
      WHERE session_id = $1 AND status IN ('authorized', 'consuming', 'broadcast_pending')
     UNION ALL
     SELECT 1 FROM vex_inference_deposit_executions WHERE session_id = $1 AND status IN ('asked', 'submitted')`,
  ],
  [
    "lighter_unresolved",
    `SELECT 1 FROM lighter_order_execution_intents
      WHERE session_id = $1
        AND (execution_state IN ('signed', 'submitted', 'api_accepted', 'sequencer_pending', 'ambiguous')
          OR (execution_state = 'approval_pending' AND approval_status = 'approved'
              AND (nonce_reservation_id IS NOT NULL OR expires_at > NOW())))
     UNION ALL
     SELECT 1 FROM lighter_oco_execution_intents
      WHERE session_id = $1
        AND (execution_state IN ('signed', 'submitted', 'api_accepted', 'sequencer_pending', 'ambiguous')
          OR (execution_state = 'approval_pending' AND approval_status = 'approved'
              AND (nonce_reservation_id IS NOT NULL OR expires_at > NOW())))
     UNION ALL
     SELECT 1 FROM lighter_order_lifecycle_intents
      WHERE session_id = $1
        AND (execution_state IN ('nonce_reserved', 'signed', 'submission_staged', 'api_accepted', 'sequencer_pending', 'ambiguous')
          OR (execution_state IN ('approved', 'pre_submit_revalidated') AND expires_at > NOW()))
     UNION ALL
     SELECT 1 FROM lighter_fee_authorization_intents
      WHERE session_id = $1
        AND (execution_state IN ('tier_change_staged', 'signing', 'submission_staged', 'submitted', 'ambiguous')
          OR (execution_state IN ('approved', 'tier_ready') AND expires_at > NOW()))
     UNION ALL
     SELECT 1 FROM lighter_withdrawal_intents
      WHERE session_id = $1
        AND (execution_state IN ('nonce_reserved', 'signed', 'submission_staged', 'api_accepted', 'l2_pending',
                                 'manual_claim_staged', 'manual_claim_submitted', 'ambiguous')
          OR (execution_state = 'approved' AND expires_at > NOW()))
     UNION ALL
     SELECT 1 FROM lighter_withdrawal_claim_attempts
      WHERE session_id = $1 AND state IN ('approved', 'staged', 'submitted', 'confirming', 'ambiguous')
     UNION ALL
     SELECT 1 FROM lighter_leverage_intents
      WHERE execution_state IN ('signing', 'signed', 'submission_staged', 'submitted', 'ambiguous') AND created_at >= $3`,
  ],
];

/** Must run in the caller's transaction, under the session control lock. */
export async function checkMissionQuiet(
  client: PoolClient,
  mission: { readonly sessionId: string; readonly missionId: string },
): Promise<MissionQuiet> {
  const { rows: runs } = await client.query<{ id: string; started_at: Date | null }>(
    `SELECT id, started_at FROM mission_runs WHERE mission_id = $1 AND session_id = $2
      ORDER BY started_at DESC NULLS LAST, id DESC FOR UPDATE`,
    [mission.missionId, mission.sessionId],
  );
  const latest = runs[0];
  // Without a run, or without knowing when the first began, nothing is proven.
  if (latest === undefined || runs.some((run) => run.started_at === null)) return { quiet: false, reasons: ["run_active"] };
  const began = runs[runs.length - 1]?.started_at;

  const params = [mission.sessionId, [...TERMINAL_RUN_STATUSES], began];
  const reasons = new Set<NotQuietReason>();
  for (const [reason, sql] of CHECKS) {
    // `$n::…` so each statement takes the same three values.
    const { rows } = await client.query<{ found: boolean }>(
      `SELECT EXISTS (${sql}) AS found WHERE $1::text IS NOT NULL AND $2::text[] IS NOT NULL AND $3::timestamptz IS NOT NULL`,
      params,
    );
    if (rows[0]?.found !== false) reasons.add(reason);
  }
  const money = await getUnresolvedMoneyStateForSession(client, mission.sessionId);
  if (!money.clear)
    for (const { kind } of money.reasons)
      reasons.add(
        kind === "approval_queue_pending"
          ? "approval_waiting"
          : kind === "lighter_onboarding_unresolved"
            ? "lighter_unresolved"
            : "money_unresolved",
      );
  return reasons.size === 0 ? { quiet: true, missionRunId: latest.id } : { quiet: false, reasons: [...reasons] };
}

/** One look, for waiting. Only `recordMissionHandover` makes it hold. */
export async function readMissionQuiet(mission: {
  readonly sessionId: string;
  readonly missionId: string;
}): Promise<MissionQuiet> {
  return withTransaction(async (client) => {
    await acquireSessionControlLock(client, mission.sessionId);
    return checkMissionQuiet(client, mission);
  });
}

export type RecordHandoverOutcome =
  | { readonly outcome: "recorded" }
  | { readonly outcome: "not_quiet"; readonly reasons: readonly NotQuietReason[] }
  | { readonly outcome: "already_handed_over" }
  | { readonly outcome: "mission_not_found" };

/** Proves the mission quiet and blocks it here, or changes nothing. Call it BEFORE anything is sent. */
export async function recordMissionHandover(
  input: Omit<NewHandover, "missionRunId">,
): Promise<RecordHandoverOutcome> {
  return withTransaction(async (client): Promise<RecordHandoverOutcome> => {
    await acquireSessionControlLock(client, input.sessionId);
    const mission = await getMissionForUpdate(client, input.missionId);
    if (mission === null || mission.rootSessionId !== input.sessionId) return { outcome: "mission_not_found" };
    if ((await findBlockingHandover(input.missionId, client)) !== null) return { outcome: "already_handed_over" };
    const state = await checkMissionQuiet(client, input);
    if (!state.quiet) return { outcome: "not_quiet", reasons: state.reasons };
    await insertSendingHandover(client, { ...input, missionRunId: state.missionRunId });
    return { outcome: "recorded" };
  });
}
