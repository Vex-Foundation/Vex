/**
 * What a spending-limits change means, decided in main (contract rule 6,
 * `vex-app/docs/SPEND_LIMITS.md`). Pure: no IPC, no database, no vault.
 *
 * WIDENING is anything that lets Vex spend more on its own than the stored
 * row allows: a limit raised, a limit turned off (null), or Pause all turned
 * off. Only a widening change needs the password or a touch. Lowering a
 * limit, turning a limit on, and pausing are brakes and never wait on re-auth.
 */

import type { AuditDetails, AuditEvent } from "@vex-agent/db/repos/audit-events.js";
import { spendLimitValueIssue } from "@shared/schemas/spend-limits.js";

export interface SpendLimitsState {
  readonly perTradeUsd: number | null;
  readonly dailyUsd: number | null;
  readonly paused: boolean;
}

/** True when moving one limit from `before` to `after` raises what Vex may spend. */
export function limitWidens(before: number | null, after: number | null): boolean {
  if (before === null) return false; // already off: nothing can be wider
  if (after === null) return true; // turning a limit off
  return after > before;
}

export function changeWidens(before: SpendLimitsState, after: SpendLimitsState): boolean {
  return (
    limitWidens(before.perTradeUsd, after.perTradeUsd)
    || limitWidens(before.dailyUsd, after.dailyUsd)
    || (before.paused && !after.paused)
  );
}

export type SpendLimitField = "perTradeUsd" | "dailyUsd";

/** The first limit that is not acceptable, or null. */
export function invalidLimit(input: { readonly perTradeUsd: number | null; readonly dailyUsd: number | null }): SpendLimitField | null {
  if (spendLimitValueIssue(input.perTradeUsd) !== null) return "perTradeUsd";
  if (spendLimitValueIssue(input.dailyUsd) !== null) return "dailyUsd";
  return null;
}

/** "$240", "$240.50", "$1,200". */
function usd(value: number): string {
  const cents = Math.round(value * 100);
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

/** "per trade $100, per day off": at most 47 characters, inside the row's 64. */
export function describeLimits(state: Pick<SpendLimitsState, "perTradeUsd" | "dailyUsd">): string {
  const one = (value: number | null): string => (value === null ? "off" : usd(value));
  return `per trade ${one(state.perTradeUsd)}, per day ${one(state.dailyUsd)}`;
}

/** How a change was allowed: the code the audit row carries in `reason`. */
export type SpendReauthUsed = "password" | "biometric" | null;

function reasonOf(reauth: SpendReauthUsed): AuditDetails {
  return { reason: reauth === null ? "no_reauth" : `reauth_${reauth}` };
}

export const SPEND_LIMITS_AUDIT_ENTITY_ID = "spend_limits";

/**
 * The audit row for a committed limits change, or null when nothing the person
 * sees moved. A first confirmation without a value change is `accepted`.
 */
export function limitsAuditEvent(
  before: SpendLimitsState & { readonly confirmedAt: string | null },
  after: SpendLimitsState & { readonly confirmedAt: string | null },
  reauth: SpendReauthUsed,
): AuditEvent | null {
  const from = describeLimits(before);
  const to = describeLimits(after);
  if (from !== to) {
    return {
      entityType: "spend_limits",
      entityId: SPEND_LIMITS_AUDIT_ENTITY_ID,
      action: "changed",
      from,
      to,
      actor: "user",
      details: reasonOf(reauth),
    };
  }
  if (before.confirmedAt === null && after.confirmedAt !== null) {
    return {
      entityType: "spend_limits",
      entityId: SPEND_LIMITS_AUDIT_ENTITY_ID,
      action: "accepted",
      actor: "user",
      details: { value: to, ...reasonOf(reauth) },
    };
  }
  return null;
}

/** The audit row for Pause all turned on or off, or null when it did not move. */
export function pauseAuditEvent(before: boolean, after: boolean, reauth: SpendReauthUsed): AuditEvent | null {
  if (before === after) return null;
  return {
    entityType: "spend_limits",
    entityId: SPEND_LIMITS_AUDIT_ENTITY_ID,
    action: after ? "paused" : "resumed",
    actor: "user",
    details: reasonOf(reauth),
  };
}
