/**
 * Which Lighter write may run WITHOUT an approval card and its binding
 * (contract `vex-app/docs/SPEND_LIMITS.md`, rule 8).
 *
 * Only an UNAPPROVED Full-access dispatch: one `executeProtocolTool` already
 * put through Full access's spending limits, which either admitted it or sent
 * it to a card. A dispatch that RESUMES an approved card carries
 * `approved === true`, and it must prove its approval binding (the card the
 * person approved is this exact intent) whatever the session's permission. In
 * Full access such a card exists because a spending limit raised it, and
 * skipping the binding there would let any approval authorize any intent.
 */

import type { ProtocolExecutionContext } from "../types.js";

export function lighterRunsWithoutCard(
  context: Pick<ProtocolExecutionContext, "sessionPermission" | "approved">,
): boolean {
  return context.sessionPermission === "full" && context.approved !== true;
}
