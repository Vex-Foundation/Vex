/**
 * FULL ACCESS WAITS FOR THE SPENDING LIMITS (owner decision, 2026-12-14;
 * `vex-app/docs/SPEND_LIMITS.md`, "Full access needs the limits confirmed").
 *
 * Main refuses to make anything Full access until the person has confirmed
 * the spending limits once (`spend_limits.confirmed_at`). Every path that
 * creates something Full or switches something to Full asks this module
 * BEFORE it writes anything:
 *
 *   - a session or mission created Full (`database/sessions/create.ts`);
 *   - a Full session branched into a new one (`database/sessions/branch.ts`);
 *   - a Studio project created Full (`database/projects/create.ts`);
 *   - a Studio project switched to Full (`database/projects/scope.ts`).
 *
 * The refusal is `spend.confirmation_required`, and nothing is written. The
 * renderer then opens "Spending limits for Full access" and sends the same
 * request again once they are confirmed.
 *
 * FAIL CLOSED. Limits that cannot be read (a missing row, a stored value that
 * is not valid, a failed read) refuse as unconfirmed limits do.
 *
 * ONLY THE ACT OF MAKING SOMETHING FULL. Restricted is never asked, and
 * something already Full (a session, a project saved again as Full, a mission
 * run on a Full session) keeps working: this module is not on any path that
 * runs it.
 */

import type { VexDomain, VexError } from "@shared/ipc/result.js";
import {
  readSpendConfirmationWith,
  type SpendConfirmation,
  type SpendConfirmationReader,
} from "@vex-agent/db/repos/spend-limits.js";

export type SpendConfirmationRefusalReason = Exclude<SpendConfirmation, "confirmed">;

export function spendConfirmationRequiredError(
  domain: VexDomain,
  reason: SpendConfirmationRefusalReason,
  correlationId: string,
): VexError {
  return {
    code: "spend.confirmation_required",
    domain,
    message:
      reason === "unconfirmed"
        ? "Confirm your spending limits before choosing Full access. Nothing was changed."
        : "Vex could not read your spending limits, so Full access waits. Nothing was changed.",
    retryable: false,
    userActionable: true,
    redacted: true,
    correlationId,
    details: { reason },
  };
}

/**
 * The refusal for making something Full access now, or null when the limits
 * were confirmed. `reader` may be a client inside a transaction: on any
 * answer but null the caller rolls that transaction back.
 */
export async function fullAccessConfirmationRefusal(
  reader: SpendConfirmationReader,
  domain: VexDomain,
  correlationId: string,
): Promise<VexError | null> {
  const confirmation = await readSpendConfirmationWith(reader);
  if (confirmation === "confirmed") return null;
  return spendConfirmationRequiredError(domain, confirmation, correlationId);
}
