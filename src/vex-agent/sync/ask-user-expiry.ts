/**
 * Ask-user EXPIRY: the sweep that makes "a question waits 24 hours, then the
 * turn goes on" true, and the durable floor under every ask-user continuation.
 *
 * Two passes per tick:
 *
 *   1. EXPIRE, THEN RESUME. Each overdue `pending` row is settled `expired`
 *      with its honest tool result, in one transaction, and only then is its
 *      turn continued. The row's settled state is the fact; the turn is the
 *      notification. A compare-and-set miss means the user answered or skipped
 *      in the same instant: that path owns the result, and this sweep writes
 *      no second one.
 *   2. RECOVER. Every settled row whose turn never completed (the app quit
 *      mid-turn, the session lease stayed busy past the retry ladder) has its
 *      turn continued now. The continuation is guarded by the row under the
 *      session lease, so a turn that an in-process continuation is already
 *      running is never run twice.
 *
 * A continuation that cannot run now (`busy`) is counted, not retried here:
 * the next tick finds the row again. One that throws is closed anyway, so a
 * provider outage does not turn into a turn attempt every minute.
 *
 * NEVER SIGNS, NEVER SPENDS, NEVER APPROVES. Its whole authority is "a deadline
 * passed" and "a turn is still owed".
 */

import * as askUserRequestsRepo from "@vex-agent/db/repos/ask-user-requests.js";
import {
  continueAskUserTurn,
  expireAskUser,
  type AskUserTurnOutcome,
} from "@vex-agent/engine/core/ask-user-resume.js";
import logger from "@utils/logger.js";

/** Bounded batch per pass: each row can run a model turn under the session lease. */
const BATCH = 20;

export interface AskUserExpiryResult {
  readonly expired: number;
  /** Overdue rows the user settled first. Not an error. */
  readonly casMiss: number;
  /** Turns continued, from either pass. */
  readonly resumed: number;
  /** Turns owed whose session was busy; the next tick tries again. */
  readonly busy: number;
  readonly failed: number;
}

export async function expireOverdueAskUserQuestions(): Promise<AskUserExpiryResult> {
  let expired = 0;
  let casMiss = 0;
  let resumed = 0;
  let busy = 0;
  let failed = 0;
  const handled = new Set<string>();

  const count = (outcome: AskUserTurnOutcome): void => {
    if (outcome === "resumed") resumed += 1;
    else if (outcome === "busy") busy += 1;
    else if (outcome === "turn_failed") failed += 1;
  };

  const continueTurn = async (row: { id: string; sessionId: string }): Promise<void> => {
    handled.add(row.id);
    try {
      count(await continueAskUserTurn({ requestId: row.id, sessionId: row.sessionId }));
    } catch (err) {
      failed += 1;
      logger.warn("ask_user_expiry.continue_failed", {
        requestId: row.id,
        sessionId: row.sessionId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // Pass 1: expire first, then resume.
  for (const row of await askUserRequestsRepo.listOverdue(BATCH)) {
    let settled: Awaited<ReturnType<typeof expireAskUser>>;
    try {
      settled = await expireAskUser({ requestId: row.id, sessionId: row.sessionId });
    } catch (err) {
      failed += 1;
      logger.warn("ask_user_expiry.expire_failed", {
        requestId: row.id,
        sessionId: row.sessionId,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    if (settled.outcome !== "settled") {
      casMiss += 1;
      logger.info("ask_user_expiry.cas_miss", { requestId: row.id, outcome: settled.outcome });
      continue;
    }
    expired += 1;
    await continueTurn(row);
  }

  // Pass 2: turns that were settled but never consumed.
  for (const row of await askUserRequestsRepo.listOutstandingResumes(BATCH)) {
    if (handled.has(row.id)) continue;
    await continueTurn(row);
  }

  if (expired + casMiss + resumed + busy + failed > 0) {
    logger.info("ask_user_expiry.swept", { expired, casMiss, resumed, busy, failed });
  }
  return { expired, casMiss, resumed, busy, failed };
}
