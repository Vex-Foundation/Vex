/**
 * The person's spending limits for Full access (migration 193, contract
 * `vex-app/docs/SPEND_LIMITS.md`).
 *
 * ONE ROW, SEEDED. The migration seeds id = 1 with $100 per trade, $500 per
 * day, not paused, never confirmed, revision 1. A missing row is not "no
 * limits": `readSpendLimits` throws, and the guard that reads it fails closed
 * to an approval card.
 *
 * ONLY THE PERSON WRITES HERE. The caller is the settings IPC; the agent has
 * no tool and no prompt path to this module's writer. Whether a change widens
 * authority, and so needs re-auth, is decided by the IPC layer, not here.
 *
 * Writes are compare-and-set on `revision`, the `lighter-trading-limits`
 * pattern: a stale revision fails even when the values are identical, and an
 * identical write at the CURRENT revision returns the row without moving it.
 */

import { getPool, queryOneWith, queryWith, type Executor } from "../client.js";
import { notifySpendChanged } from "./spend-changes.js";
import { usedLast24hUsdWith } from "./spend-ledger.js";

export interface SpendLimitsRow {
  readonly perTradeUsd: number | null;
  readonly dailyUsd: number | null;
  readonly paused: boolean;
  readonly confirmedAt: string | null;
  readonly revision: number;
  readonly updatedAt: string;
}

export interface WriteSpendLimitsInput {
  readonly perTradeUsd: number | null;
  readonly dailyUsd: number | null;
  readonly paused: boolean;
  /** True sets `confirmed_at` when it is not set yet. */
  readonly confirm: boolean;
  readonly expectedRevision: number;
}

/** The highest limit the person can set, in US dollars. */
export const SPEND_LIMIT_MAX_USD = 1_000_000;

export class SpendLimitsRevisionConflict extends Error {
  readonly current: SpendLimitsRow;

  constructor(current: SpendLimitsRow) {
    super(`The spending limits changed since they were read (now at revision ${current.revision}).`);
    this.name = "SpendLimitsRevisionConflict";
    this.current = current;
  }
}

/** A limit that is negative, above the maximum, or not a finite number. */
export class SpendLimitsInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpendLimitsInvalid";
  }
}

const SELECT_COLUMNS =
  "per_trade_usd::text AS per_trade_usd, daily_usd::text AS daily_usd, paused, confirmed_at, revision, updated_at";

export async function readSpendLimits(): Promise<SpendLimitsRow> {
  return readSpendLimitsWith(getPool());
}

/** {@link readSpendLimits} on a given executor, so admission reads inside its own lock. */
export async function readSpendLimitsWith(exec: Executor): Promise<SpendLimitsRow> {
  const row = await queryOneWith<Record<string, unknown>>(
    exec,
    `SELECT ${SELECT_COLUMNS} FROM spend_limits WHERE id = 1`,
  );
  if (row === null) {
    throw new Error("The spending limits row is missing; migration 193 seeds it.");
  }
  return mapSpendLimitsRow(row);
}

/**
 * Compare-and-set write. Throws {@link SpendLimitsRevisionConflict} when
 * `expectedRevision` no longer describes the stored row, and
 * {@link SpendLimitsInvalid} for a value out of range.
 */
export async function writeSpendLimits(input: WriteSpendLimitsInput): Promise<SpendLimitsRow> {
  const perTrade = assertLimit(input.perTradeUsd, "per-trade");
  const daily = assertLimit(input.dailyUsd, "daily");
  if (typeof input.paused !== "boolean" || typeof input.confirm !== "boolean") {
    throw new SpendLimitsInvalid("Pause and confirm must be true or false.");
  }
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
    throw new SpendLimitsInvalid("The spending limits revision is invalid.");
  }

  // One statement decides both cases: an identical value at the CURRENT
  // revision returns the row untouched, anything else bumps the revision.
  const rows = await queryWith<Record<string, unknown>>(
    getPool(),
    `UPDATE spend_limits SET
       per_trade_usd = $1::numeric,
       daily_usd = $2::numeric,
       paused = $3::boolean,
       confirmed_at = CASE WHEN $4::boolean THEN COALESCE(confirmed_at, NOW()) ELSE confirmed_at END,
       revision = CASE WHEN ${UNCHANGED} THEN revision ELSE revision + 1 END,
       updated_at = CASE WHEN ${UNCHANGED} THEN updated_at ELSE NOW() END
     WHERE id = 1 AND revision = $5
     RETURNING ${SELECT_COLUMNS}`,
    [perTrade, daily, input.paused, input.confirm, input.expectedRevision],
  );
  const row = rows[0];
  if (row === undefined) {
    throw new SpendLimitsRevisionConflict(await readSpendLimits());
  }
  const written = mapSpendLimitsRow(row);
  notifySpendChanged();
  return written;
}

const UNCHANGED =
  "(per_trade_usd IS NOT DISTINCT FROM $1::numeric"
  + " AND daily_usd IS NOT DISTINCT FROM $2::numeric"
  + " AND paused = $3::boolean"
  + " AND (NOT $4::boolean OR confirmed_at IS NOT NULL))";

/** Reserved and committed spend over the rolling last 24 hours, in USD. */
export async function usedLast24hUsd(): Promise<number> {
  return usedLast24hUsdWith(getPool());
}

export function mapSpendLimitsRow(row: Record<string, unknown>): SpendLimitsRow {
  return {
    perTradeUsd: toLimit(row.per_trade_usd),
    dailyUsd: toLimit(row.daily_usd),
    paused: row.paused === true,
    confirmedAt: row.confirmed_at === null || row.confirmed_at === undefined
      ? null
      : toIso(row.confirmed_at),
    revision: Number(row.revision),
    updatedAt: toIso(row.updated_at),
  };
}

function toLimit(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error("A stored spending limit is not a valid amount.");
  }
  return n;
}

function assertLimit(value: number | null, label: string): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SpendLimitsInvalid(`The ${label} limit must be a finite number of dollars, or off.`);
  }
  if (value < 0 || value > SPEND_LIMIT_MAX_USD) {
    throw new SpendLimitsInvalid(
      `The ${label} limit must be between $0 and $${SPEND_LIMIT_MAX_USD.toLocaleString("en-US")}, or off.`,
    );
  }
  return value;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}
