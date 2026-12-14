/**
 * The person's spending limits for Full access, as main serves and changes
 * them (contract `vex-app/docs/SPEND_LIMITS.md`, rule 6).
 *
 * ONLY THE PERSON CHANGES THEM, and only here: the settings IPC is the one
 * caller, and the agent has no tool or prompt path to it.
 *
 * THE ORDER OF EVERY CHANGE
 *   1. The values are checked (`spend.invalid`) before anything is read.
 *   2. The stored row is read and its revision compared with the editor's. A
 *      stale editor is told (`spend.revision_conflict`, with the current view)
 *      before anyone is asked for a password or a touch.
 *   3. Main decides whether the change WIDENS authority against that row. A
 *      widening change needs `reauth` (`spend.reauth_required`) and a verified
 *      password or touch (`spend.reauth_failed`). A narrowing change never
 *      waits on re-auth, and a `reauth` it carries is not used.
 *   4. The write is compare-and-set on the same revision, so the row the
 *      decision was made against is the row that gets replaced; a change that
 *      landed during the touch is a conflict, never an overwrite.
 *   5. The committed change is audited, with whether re-auth was used.
 *
 * Fail closed: anything unexpected is an error, and nothing is written.
 */

import { err, ok, type Result, type VexError, type VexErrorCode } from "@shared/ipc/result.js";
import type { SpendLimitsView, SetSpendPauseInput, SpendReauth, UpdateSpendLimitsInput } from "@shared/schemas/spend-limits.js";
import type { AuditEvent } from "@vex-agent/db/repos/audit-events.js";
import type { SpendLimitsRow, WriteSpendLimitsInput } from "@vex-agent/db/repos/spend-limits.js";
import {
  changeWidens,
  invalidLimit,
  limitsAuditEvent,
  pauseAuditEvent,
  type SpendReauthUsed,
} from "./policy.js";
import { reauthFailureMessage, type SpendReauthOutcome } from "./reauth.js";

export interface SpendLimitsServiceDeps {
  readonly readRow: () => Promise<SpendLimitsRow>;
  readonly writeRow: (input: WriteSpendLimitsInput) => Promise<SpendLimitsRow>;
  readonly usedLast24hUsd: () => Promise<number>;
  /** The current row when `cause` is the repo's revision conflict; null otherwise. */
  readonly conflictOf: (cause: unknown) => SpendLimitsRow | null;
  /** True when `cause` is the repo's own refusal of a value. */
  readonly isInvalid: (cause: unknown) => boolean;
  readonly reauth: (reauth: SpendReauth) => Promise<SpendReauthOutcome>;
  readonly audit: (event: AuditEvent) => void;
  /** The start-up execution gate (`lifecycle/execution-gate.ts`). */
  readonly isExecutionGateOpen: () => boolean;
  readonly executionGateRefusal: (correlationId: string) => VexError;
  /** "Touch ID" or "Windows Hello", for the refusal's sentence. */
  readonly biometricName: () => string;
}

function refusal(
  code: VexErrorCode,
  message: string,
  correlationId: string,
  extra: Partial<Pick<VexError, "details" | "retryAfterMs" | "retryable">> = {},
): Result<never> {
  return err({
    code,
    domain: "settings",
    message,
    retryable: false,
    userActionable: true,
    redacted: true,
    correlationId,
    ...extra,
  });
}

function viewOf(row: SpendLimitsRow, usedLast24hUsd: number): SpendLimitsView {
  return {
    perTradeUsd: row.perTradeUsd,
    dailyUsd: row.dailyUsd,
    paused: row.paused,
    usedLast24hUsd,
    confirmedAt: row.confirmedAt,
    revision: row.revision,
  };
}

async function conflict(current: SpendLimitsRow, deps: SpendLimitsServiceDeps, correlationId: string): Promise<Result<never>> {
  const view = viewOf(current, await deps.usedLast24hUsd());
  return refusal(
    "spend.revision_conflict",
    "Your spending limits changed since this screen read them. Check the current values and try again.",
    correlationId,
    { details: { current: view } },
  );
}

/** Re-auth for a widening change; null when it is allowed to go on. */
async function requireReauth(
  reauth: SpendReauth | undefined,
  deps: SpendLimitsServiceDeps,
  correlationId: string,
): Promise<{ readonly refused: Result<never> } | { readonly method: SpendReauthUsed }> {
  if (reauth === undefined) {
    return {
      refused: refusal(
        "spend.reauth_required",
        `This lets Vex spend more on its own, so it needs your password or ${deps.biometricName()}.`,
        correlationId,
      ),
    };
  }
  const outcome = await deps.reauth(reauth);
  if (outcome.ok) return { method: outcome.method };
  return {
    refused: refusal("spend.reauth_failed", reauthFailureMessage(outcome.reason, deps.biometricName()), correlationId, {
      retryable: true,
      details: { reason: outcome.reason },
      ...(outcome.retryAfterMs !== undefined && { retryAfterMs: outcome.retryAfterMs }),
    }),
  };
}

/** Write, mapping the repo's own refusals; anything else rethrows. */
async function write(
  input: WriteSpendLimitsInput,
  deps: SpendLimitsServiceDeps,
  correlationId: string,
): Promise<{ readonly row: SpendLimitsRow } | { readonly refused: Result<never> }> {
  try {
    return { row: await deps.writeRow(input) };
  } catch (cause) {
    const current = deps.conflictOf(cause);
    if (current !== null) return { refused: await conflict(current, deps, correlationId) };
    if (deps.isInvalid(cause)) {
      return { refused: refusal("spend.invalid", "A spending limit must be between $0 and $1,000,000, in whole cents.", correlationId) };
    }
    throw cause;
  }
}

export async function readSpendLimitsView(deps: SpendLimitsServiceDeps): Promise<Result<SpendLimitsView>> {
  const [row, used] = await Promise.all([deps.readRow(), deps.usedLast24hUsd()]);
  return ok(viewOf(row, used));
}

export async function updateSpendLimits(
  input: UpdateSpendLimitsInput,
  deps: SpendLimitsServiceDeps,
  correlationId: string,
): Promise<Result<SpendLimitsView>> {
  const field = invalidLimit(input);
  if (field !== null) {
    return refusal(
      "spend.invalid",
      "A spending limit must be between $0 and $1,000,000, in whole cents.",
      correlationId,
      { details: { field } },
    );
  }

  const before = await deps.readRow();
  if (before.revision !== input.expectedRevision) return conflict(before, deps, correlationId);

  const after = { perTradeUsd: input.perTradeUsd, dailyUsd: input.dailyUsd, paused: before.paused };
  let method: SpendReauthUsed = null;
  if (changeWidens(before, after)) {
    const checked = await requireReauth(input.reauth, deps, correlationId);
    if ("refused" in checked) return checked.refused;
    method = checked.method;
  }

  const written = await write(
    { ...after, confirm: input.confirm === true, expectedRevision: input.expectedRevision },
    deps,
    correlationId,
  );
  if ("refused" in written) return written.refused;

  const event = limitsAuditEvent(before, written.row, method);
  if (event !== null) deps.audit(event);
  return ok(viewOf(written.row, await deps.usedLast24hUsd()));
}

export async function setSpendPause(
  input: SetSpendPauseInput,
  deps: SpendLimitsServiceDeps,
  correlationId: string,
): Promise<Result<SpendLimitsView>> {
  const before = await deps.readRow();
  if (before.revision !== input.expectedRevision) return conflict(before, deps, correlationId);

  const after = { perTradeUsd: before.perTradeUsd, dailyUsd: before.dailyUsd, paused: input.paused };
  let method: SpendReauthUsed = null;
  if (changeWidens(before, after)) {
    // Pause ON is a brake and is never gated. Pause OFF hands spending back
    // to Vex, so like every other widening it waits for the runtime to be up.
    if (!deps.isExecutionGateOpen()) return err(deps.executionGateRefusal(correlationId));
    const checked = await requireReauth(input.reauth, deps, correlationId);
    if ("refused" in checked) return checked.refused;
    method = checked.method;
  }

  const written = await write({ ...after, confirm: false, expectedRevision: input.expectedRevision }, deps, correlationId);
  if ("refused" in written) return written.refused;

  const event = pauseAuditEvent(before.paused, written.row.paused, method);
  if (event !== null) deps.audit(event);
  return ok(viewOf(written.row, await deps.usedLast24hUsd()));
}
