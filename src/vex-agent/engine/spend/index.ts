/**
 * The spending-limits guard for Full access (contract
 * `vex-app/docs/SPEND_LIMITS.md`).
 *
 * Every Full-access auto-execute point asks {@link admitAutonomousSpend}
 * before a money action runs:
 *
 *  - `not_covered`: Restricted, an action the person approved on a card, or a
 *    risk-reducing action; also every action while both limits are off and
 *    Pause all is off. The caller proceeds exactly as it did before limits
 *    existed.
 *  - `allow`: the action fits. A reservation now holds its dollars in the
 *    ledger; the caller MUST settle it with {@link settleSpend}, `committed`
 *    on success and `released` on failure, refusal or throw.
 *  - `ask`: the action goes to a normal approval card, the path Restricted
 *    uses, and `sentence` tells the agent why in plain words.
 *
 * FAIL CLOSED. Anything that stops the guard from reading the limits or the
 * ledger turns a covered action into `ask` with reason `unreadable`.
 */

import logger from "@utils/logger.js";
import {
  readSpendLimits as readSpendLimitsRow,
  readSpendLimitsWith,
  usedLast24hUsd,
  type SpendLimitsRow,
} from "../../db/repos/spend-limits.js";
import { settleSpendReservation, withSpendAdmissionLock } from "../../db/repos/spend-ledger.js";
import {
  dailySentence,
  pausedSentence,
  perTradeSentence,
  unpricedSentence,
  unreadableSentence,
} from "./sentences.js";

export { subscribeSpendChanges } from "../../db/repos/spend-changes.js";
export { formatUsd } from "./sentences.js";

export type SpendActor = {
  readonly sessionId: string;
  readonly missionRunId: string | null;
  readonly projectId: string | null;
};

export type SpendPermission = "restricted" | "full";

export type SpendAsk = {
  readonly actor: SpendActor;
  readonly permission: SpendPermission;
  /** True when resuming from a card the person approved. */
  readonly approved: boolean;
  readonly toolName: string;
  /** The registry action kind or a Lighter op. */
  readonly actionKind: string;
  /** Contract rule 4: cancel, close, reduce-only, withdraw to self, reads. */
  readonly riskReducing: boolean;
  /** Pre-execution estimate in US dollars; null means unpriced. */
  readonly usd: number | null;
};

export type SpendAskReason = "per_trade" | "daily" | "paused" | "unpriced" | "unreadable";

export type SpendDecision =
  | { readonly kind: "not_covered" }
  | { readonly kind: "allow"; readonly reservationId: string }
  | {
    readonly kind: "ask";
    readonly reason: SpendAskReason;
    readonly limitUsd: number | null;
    readonly usedUsd: number | null;
    readonly usd: number | null;
    readonly sentence: string;
  };

export type SpendAskDecision = Extract<SpendDecision, { kind: "ask" }>;

export interface SpendLimitsView {
  readonly perTradeUsd: number | null;
  readonly dailyUsd: number | null;
  readonly paused: boolean;
  readonly usedLast24hUsd: number;
  readonly confirmedAt: string | null;
  readonly revision: number;
}

const NOT_COVERED: SpendDecision = { kind: "not_covered" };

/** True when this ask can never be counted, before any read. */
function isExempt(ask: Pick<SpendAsk, "permission" | "approved" | "riskReducing">): boolean {
  return ask.permission !== "full" || ask.approved === true || ask.riskReducing === true;
}

function limitsAreOff(limits: SpendLimitsRow): boolean {
  return limits.perTradeUsd === null && limits.dailyUsd === null && !limits.paused;
}

/** Whole cents, rounded UP: an estimate never counts for less than it is. */
function toCentsUp(usd: number): number {
  return Math.ceil(Number((usd * 100).toFixed(6)));
}

/** Whole cents of a stored limit. */
function toCents(usd: number): number {
  return Math.round(usd * 100);
}

function normalizeUsd(usd: number | null): number | null {
  if (usd === null || typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return null;
  return usd;
}

/**
 * Admit one autonomous money action. Never throws: every failure to read the
 * limits or the ledger is an `ask` with reason `unreadable`.
 */
export async function admitAutonomousSpend(ask: SpendAsk): Promise<SpendDecision> {
  if (isExempt(ask)) return NOT_COVERED;
  const usd = normalizeUsd(ask.usd);
  try {
    return await withSpendAdmissionLock(readSpendLimitsWith, async (tx): Promise<SpendDecision> => {
      const limits = await tx.readLimits();
      if (limitsAreOff(limits)) return NOT_COVERED;
      if (limits.paused) {
        return { kind: "ask", reason: "paused", limitUsd: null, usedUsd: null, usd, sentence: pausedSentence() };
      }
      if (usd === null) {
        return { kind: "ask", reason: "unpriced", limitUsd: null, usedUsd: null, usd: null, sentence: unpricedSentence() };
      }
      const cents = toCentsUp(usd);
      if (limits.perTradeUsd !== null && cents > toCents(limits.perTradeUsd)) {
        return {
          kind: "ask",
          reason: "per_trade",
          limitUsd: limits.perTradeUsd,
          usedUsd: null,
          usd,
          sentence: perTradeSentence(usd, limits.perTradeUsd),
        };
      }
      await tx.expireOpenReservations();
      const used = await tx.usedLast24hUsd();
      if (limits.dailyUsd !== null) {
        const usedCents = toCentsUp(used);
        if (usedCents + cents > toCents(limits.dailyUsd)) {
          const remaining = Math.max(0, toCents(limits.dailyUsd) - usedCents) / 100;
          return {
            kind: "ask",
            reason: "daily",
            limitUsd: limits.dailyUsd,
            usedUsd: used,
            usd,
            sentence: dailySentence(usd, limits.dailyUsd, remaining),
          };
        }
      }
      const reservationId = await tx.reserve({
        actor: ask.actor,
        toolName: ask.toolName,
        actionKind: ask.actionKind,
        usd: cents / 100,
      });
      return { kind: "allow", reservationId };
    });
  } catch (err) {
    logger.warn("spend.admit.unreadable", {
      toolName: ask.toolName,
      actionKind: ask.actionKind,
      error: err instanceof Error ? err.message : String(err),
    });
    return unreadableAsk(usd);
  }
}

/** What a dispatch learns about itself once a limit is known to be on. */
export interface SpendAssessment {
  /** Pre-execution estimate in US dollars; null means unpriced. */
  readonly usd: number | null;
  /**
   * True when reading the prepared action showed it is risk-reducing (a
   * reduce-only order, a modify that does not raise notional). Never counted.
   */
  readonly riskReducing?: boolean;
}

/**
 * {@link admitAutonomousSpend} that prices only when it has to. With both
 * limits off and Pause all off, nothing is read or priced and nothing changes
 * from before limits existed; while paused the price does not matter. An
 * assessment that throws is an unpriced, counted action.
 */
export async function admitAutonomousSpendPriced(
  ask: Omit<SpendAsk, "usd"> & { readonly assess: () => Promise<SpendAssessment> },
): Promise<SpendDecision> {
  const { assess, ...rest } = ask;
  if (isExempt(rest)) return NOT_COVERED;
  let limits: SpendLimitsRow;
  try {
    limits = await readSpendLimitsRow();
  } catch (err) {
    logger.warn("spend.admit.unreadable", {
      toolName: rest.toolName,
      actionKind: rest.actionKind,
      error: err instanceof Error ? err.message : String(err),
    });
    return unreadableAsk(null);
  }
  if (limitsAreOff(limits)) return NOT_COVERED;
  let assessment: SpendAssessment;
  try {
    assessment = await assess();
  } catch (err) {
    logger.info("spend.price.failed", {
      toolName: rest.toolName,
      actionKind: rest.actionKind,
      error: err instanceof Error ? err.message : String(err),
    });
    assessment = { usd: null };
  }
  if (assessment.riskReducing === true) return NOT_COVERED;
  return admitAutonomousSpend({ ...rest, usd: assessment.usd });
}

function unreadableAsk(usd: number | null): SpendDecision {
  return { kind: "ask", reason: "unreadable", limitUsd: null, usedUsd: null, usd, sentence: unreadableSentence() };
}

/**
 * Settle a reservation: `committed` when the action succeeded, `released`
 * when it failed, was refused or threw. Never throws, so it is safe in a
 * `finally`. A settle that cannot reach the database leaves the row
 * `reserved`, which keeps counting until it expires: the safe direction.
 */
export async function settleSpend(
  reservationId: string,
  outcome: "committed" | "released",
): Promise<void> {
  try {
    await settleSpendReservation(reservationId, outcome);
  } catch (err) {
    logger.warn("spend.settle.failed", {
      outcome,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** The limits plus the rolling 24-hour usage, for the settings surface. */
export async function readSpendLimitsView(): Promise<SpendLimitsView> {
  const [limits, used] = await Promise.all([readSpendLimitsRow(), usedLast24hUsd()]);
  return {
    perTradeUsd: limits.perTradeUsd,
    dailyUsd: limits.dailyUsd,
    paused: limits.paused,
    usedLast24hUsd: used,
    confirmedAt: limits.confirmedAt,
    revision: limits.revision,
  };
}
