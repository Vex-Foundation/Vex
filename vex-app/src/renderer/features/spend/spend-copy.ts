/**
 * The words for spending limits in Full access (`vex-app/docs/SPEND_LIMITS.md`;
 * docs/design/H3-DESKTOP.md section 4.27): Settings > Spending, its edit and
 * re-auth dialogs, the header's PAUSE ALL cell and the first Full-access
 * confirmation. One module so the four surfaces never drift on a word.
 *
 * Nothing here decides policy. Whether a change widens what Vex may spend is
 * main's answer (`spend.reauth_required`); the amount rules below only say
 * why a typed value would be refused before it is sent, with the shared
 * `spendLimitValueIssue` that main enforces.
 */

import {
  SPEND_LIMIT_MAX_USD,
  spendLimitValueIssue,
  type SpendLimitsView,
} from "@shared/schemas/spend-limits.js";

// ── Settings > Spending ─────────────────────────────────────────────────────

export const SPENDING_SECTION_NAME = "Spending";
export const SPENDING_SECTION_HINT = "What Vex may spend on its own in Full access";
/** The section's one explanatory line, under its head. */
export const SPENDING_LEAD = "Vex asks you before any trade above these, and only you can change them.";

export const PER_TRADE_TITLE = "Per trade";
export const PER_TRADE_HELP = "The most Vex may spend in one action without asking.";
export const PER_DAY_TITLE = "Per day";
export const PER_DAY_HELP = "The most Vex may spend over the last 24 hours without asking.";
export const USED_TITLE = "Last 24 hours";
export const USED_HELP = "What Vex spent on its own, actions still running included.";
export const PAUSE_TITLE = "Pause all";
export const PAUSE_HELP = "Vex spends nothing on its own. Every money action asks you first.";
export const PAUSE_HELP_ON = "Paused. Every money action asks you first, in every chat and project.";
export const NO_LIMIT = "No limit";
export const EDIT_KEY = "Edit";

export const SPENDING_LOADING = "Reading your limits…";
export const SPENDING_UNREADABLE =
  "Vex could not read your spending limits. Until it can, every money action asks you first.";
export const SPENDING_RETRY_KEY = "Try again";

/** A refusal Vex has no sentence of its own for. */
export const SPENDING_SAVE_FAILED = "Vex could not save the change. Try again.";
/** `spend.revision_conflict`: the editor read an older revision. */
export const SPENDING_CONFLICT = "The limits changed elsewhere. Check them and try again.";

// ── Amounts ─────────────────────────────────────────────────────────────────

const WHOLE_USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const CENTS_USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "$100", "$1,250" or "$99.50": whole dollars without cents. */
export function formatUsd(value: number): string {
  return Number.isInteger(value) ? WHOLE_USD.format(value) : CENTS_USD.format(value);
}

/** A limit as a row says it: the amount, or "No limit". */
export function limitWord(value: number | null): string {
  return value === null ? NO_LIMIT : formatUsd(value);
}

/** The value a field starts with: the amount without its sign, or empty. */
export function limitFieldText(value: number | null): string {
  if (value === null) return "";
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** "$320 of $500", or "$320, no daily limit". */
export function usageLine(view: Pick<SpendLimitsView, "usedLast24hUsd" | "dailyUsd">): string {
  const used = formatUsd(view.usedLast24hUsd);
  return view.dailyUsd === null ? `${used}, no daily limit` : `${used} of ${formatUsd(view.dailyUsd)}`;
}

/** The meter's cells. */
export const USAGE_METER_CELLS = 24;

/** How many of the meter's cells are lit: the day's use against its limit. */
export function usageCells(view: Pick<SpendLimitsView, "usedLast24hUsd" | "dailyUsd">): number {
  if (view.dailyUsd === null) return 0;
  if (view.dailyUsd === 0) return view.usedLast24hUsd > 0 ? USAGE_METER_CELLS : 0;
  const share = Math.min(1, view.usedLast24hUsd / view.dailyUsd);
  // A use above nothing lights at least one cell, so a small spend is seen.
  return view.usedLast24hUsd > 0 ? Math.max(1, Math.round(share * USAGE_METER_CELLS)) : 0;
}

export const AMOUNT_LABEL = "Amount in US dollars";
export const AMOUNT_EMPTY = "Enter an amount in US dollars, or choose No limit.";
export const AMOUNT_NOT_A_NUMBER = "Enter an amount in US dollars, like 250.";
export const AMOUNT_NEGATIVE = "Enter 0 or more.";
export const AMOUNT_TOO_LARGE = `The most you can set is ${formatUsd(SPEND_LIMIT_MAX_USD)}.`;
export const AMOUNT_SUB_CENT = "Use whole cents, like 99.50.";

export type AmountRead =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly message: string };

/**
 * A typed amount read as dollars: "$1,250.50", "250" and "0" are amounts;
 * anything else says why not. The same range main enforces.
 */
export function readUsdAmount(text: string): AmountRead {
  const cleaned = text.trim().replace(/^\$/, "").replace(/,/g, "").trim();
  if (cleaned.length === 0) return { ok: false, message: AMOUNT_EMPTY };
  if (/^-/.test(cleaned)) return { ok: false, message: AMOUNT_NEGATIVE };
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) return { ok: false, message: AMOUNT_NOT_A_NUMBER };
  const value = Number(cleaned);
  switch (spendLimitValueIssue(value)) {
    case null:
      return { ok: true, value };
    case "negative":
      return { ok: false, message: AMOUNT_NEGATIVE };
    case "too_large":
      return { ok: false, message: AMOUNT_TOO_LARGE };
    case "sub_cent":
      return { ok: false, message: AMOUNT_SUB_CENT };
    case "not_finite":
      return { ok: false, message: AMOUNT_NOT_A_NUMBER };
  }
}

// ── The edit dialog ─────────────────────────────────────────────────────────

export type SpendLimitField = "perTrade" | "daily";

export function limitDialogTitle(field: SpendLimitField): string {
  return field === "perTrade" ? "Per trade limit" : "Per day limit";
}

export function limitDialogLine(field: SpendLimitField): string {
  return field === "perTrade" ? PER_TRADE_HELP : PER_DAY_HELP;
}

export const NO_LIMIT_CHOICE = "No limit";
export const NO_LIMIT_LINE = "With no limit, this never makes Vex ask. Pause all still does.";
export const SAVE_KEY = "Save";
export const SAVE_BUSY_KEY = "Saving…";
export const CANCEL_KEY = "Cancel";

// ── The re-auth dialog ──────────────────────────────────────────────────────

export const REAUTH_TITLE = "Confirm it's you";
export const REAUTH_PASSWORD_LABEL = "Master password";
export const REAUTH_WRONG = "That didn't match. Try again.";
export const REAUTH_CONFIRM_KEY = "Confirm";
export const REAUTH_CONFIRM_BUSY_KEY = "Confirming…";

/**
 * What the change does, said before the ask. The system's own Touch ID sheet
 * says "unlock your vault", so the line says what the touch confirms here.
 */
export function reauthLine(kind: "limits" | "resume", touchName: string | null): string {
  const what =
    kind === "resume"
      ? "Resuming lets Vex spend on its own again, within your limits."
      : "This lets Vex spend more on its own without asking you.";
  const confirms = kind === "resume" ? "resuming" : "the new limits";
  const how =
    touchName === null
      ? "Enter your master password to confirm."
      : `Enter your master password, or use ${touchName} to confirm ${confirms}.`;
  return `${what} ${how}`;
}

export function reauthTouchKey(touchName: string): string {
  return `Use ${touchName}`;
}

export function reauthTouchBusy(touchName: string): string {
  return `Waiting for ${touchName}…`;
}

/** The unlock throttle's wait (`retryAfterMs` on `spend.reauth_failed`). */
export function reauthThrottled(retryAfterMs: number): string {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return `Too many tries. Try again in ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}.`;
}

// ── The header's PAUSE ALL cell ─────────────────────────────────────────────

/** The words in sentence case: the sheet sets the caps. */
export const HEAD_PAUSE_WORD = "Pause all";
export const HEAD_PAUSED_WORD = "Paused";
export const HEAD_RESUME_WORD = "Resume";
export const HEAD_PAUSE_LABEL = "Pause all: Vex stops spending on its own";
export const HEAD_RESUME_LABEL = "Paused. Resume: Vex spends on its own again, within your limits";
export const HEAD_UNREADABLE_LABEL = "Pause all: Vex could not read your spending limits";

// ── The first Full-access confirmation ──────────────────────────────────────

export const FULL_ACCESS_TITLE = "Spending limits for Full access";
export const FULL_ACCESS_LINE =
  "In Full access Vex acts on its own up to these limits. Above them it asks you first. Only you can change them.";
export const FULL_ACCESS_PAUSE_NOTE =
  "Pause all stops Vex spending on its own at once. It is in the header and in Settings > Spending.";
export const FULL_ACCESS_USE_KEY = "Use these limits";
export const FULL_ACCESS_USE_BUSY_KEY = "Saving…";
export const FULL_ACCESS_UNREADABLE =
  "Vex could not read your spending limits, so Full access waits. Try again in a moment.";
export const FULL_ACCESS_LOADING = "Reading your limits…";
