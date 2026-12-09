/**
 * WHEN A LIGHTER POSITION OPENED, where Desktop saw it open.
 *
 * Lighter's account read carries no opening time, and Lighter orders never
 * reach `proj_open_positions` (the mutation matrix marks every `lighter.*`
 * tool `capture: "none"`). What Desktop does hold is its own fill ledger,
 * `lighter_fills` (migration 152): one row per fill it observed on the
 * account, with the account's position size BEFORE the fill.
 *
 * A position's opening time is claimed only when the ledger accounts for the
 * WHOLE position as it stands now: walking the market's fills newest first,
 * each fill's size after it must equal the size the next one started from
 * (the newest one: the size Lighter reports now), until a fill that took the
 * position from flat, or across zero, to the side it holds now. That fill's
 * `traded_at` is the opening. Any gap breaks the chain and the answer is
 * null: a fill outside Desktop (the venue's own site, another app, a
 * liquidation it did not observe), a fill whose size before is not known yet,
 * or more fills than the bounded walk reads. "Open for" is then absent on the
 * card, never a guess.
 *
 * READ-ONLY and a decoration: every failure (no database config, a connect
 * error, a query error, a row it cannot read) degrades to "not known" and
 * never fails the account read it decorates. Logs carry no account index,
 * market or figure.
 */

import type { Client } from "pg";
import type { LighterEnvironment } from "@tools/lighter/constants.js";
import { buildPoolConfig } from "./db-config.js";
import { runWithMainDbClient } from "./main-ipc-pg-pool.js";
import { log } from "../logger/index.js";

const CONNECT_TIMEOUT_MS = 2_000;
const QUERY_TIMEOUT_MS = 3_000;
/** The most fills walked per market; a longer history answers "not known". */
export const LIGHTER_OPENING_FILLS_PER_MARKET = 100;

const SIGNED_DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const UNSIGNED_DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
/** Decimals carried by the exact comparison; Lighter sizes carry far fewer. */
const SCALE = 18;

/** One open position as Lighter reports it now. */
export interface LighterOpenPositionKey {
  readonly marketId: number;
  readonly side: "long" | "short";
  /** The size's magnitude, as the account read carries it. */
  readonly size: string;
}

/** One fill of the market, as the ledger holds it. */
export interface LighterLedgerFill {
  readonly side: "buy" | "sell";
  readonly baseSize: string;
  /** Signed; null while the ledger does not know it yet. */
  readonly positionSizeBefore: string | null;
  readonly tradedAt: Date;
}

/** An exact decimal as a bigint at `SCALE` places, or null when it is not one. */
function scaled(value: string, pattern: RegExp): bigint | null {
  if (!pattern.test(value)) return null;
  const negative = value.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? value.slice(1) : value).split(".");
  if (fraction.length > SCALE) return null;
  const magnitude = BigInt(`${whole}${fraction.padEnd(SCALE, "0")}`);
  return negative ? -magnitude : magnitude;
}

/**
 * The opening time of `position` from the market's fills, NEWEST FIRST, or
 * null when the fills do not account for the whole position (module note).
 * Pure, so the chain rule is tested without a database.
 */
export function openedAtFromFills(
  position: LighterOpenPositionKey,
  fills: readonly LighterLedgerFill[],
): string | null {
  const magnitude = scaled(position.size, UNSIGNED_DECIMAL);
  if (magnitude === null || magnitude === 0n) return null;
  let expected = position.side === "long" ? magnitude : -magnitude;
  for (const fill of fills) {
    if (fill.positionSizeBefore === null) return null;
    const before = scaled(fill.positionSizeBefore, SIGNED_DECIMAL);
    const size = scaled(fill.baseSize, UNSIGNED_DECIMAL);
    if (before === null || size === null) return null;
    const after = fill.side === "buy" ? before + size : before - size;
    // A gap: something Desktop did not see moved the position here.
    if (after !== expected) return null;
    const opened = before === 0n || (before > 0n) !== (after > 0n);
    if (opened) {
      return Number.isNaN(fill.tradedAt.getTime()) ? null : fill.tradedAt.toISOString();
    }
    expected = before;
  }
  // The walk ran out before it reached the opening fill.
  return null;
}

interface FillRow {
  readonly market_index: number | string;
  readonly side: string;
  readonly base_size: string;
  readonly position_size_before: string | null;
  readonly traded_at: Date | string;
}

function toFill(row: FillRow): LighterLedgerFill | null {
  if (row.side !== "buy" && row.side !== "sell") return null;
  const tradedAt = row.traded_at instanceof Date ? row.traded_at : new Date(row.traded_at);
  return {
    side: row.side,
    baseSize: row.base_size,
    positionSizeBefore: row.position_size_before,
    tradedAt,
  };
}

/**
 * Opening times by market id for the account's open positions. A market is
 * present only where the ledger accounts for its whole position. Never
 * throws: an empty map is the answer for every failure.
 */
export async function readLighterPositionOpenings(input: {
  readonly environment: LighterEnvironment;
  readonly accountIndex: number;
  readonly positions: readonly LighterOpenPositionKey[];
}): Promise<ReadonlyMap<number, string>> {
  const empty: ReadonlyMap<number, string> = new Map();
  if (input.positions.length === 0) return empty;
  let cfg: Awaited<ReturnType<typeof buildPoolConfig>>;
  try {
    cfg = await buildPoolConfig();
  } catch {
    return empty;
  }
  if (cfg === null) return empty;
  const markets = [...new Set(input.positions.map((p) => p.marketId))];
  try {
    return await runWithMainDbClient(
      cfg,
      {
        logPrefix: "[lighter-position-openings-db]",
        timeouts: { connectTimeoutMs: CONNECT_TIMEOUT_MS, statementTimeoutMs: QUERY_TIMEOUT_MS },
        onConnectFailed: () => empty,
      },
      async (client: Client) => {
        const result = await client.query<FillRow>(
          `SELECT market_index, side, base_size, position_size_before, traded_at
             FROM (
               SELECT market_index, side, base_size, position_size_before, traded_at,
                      ROW_NUMBER() OVER (
                        PARTITION BY market_index
                        ORDER BY traded_at DESC, provider_trade_id::numeric DESC, id DESC
                      ) AS rn
                 FROM lighter_fills
                WHERE environment = $1 AND account_index = $2 AND market_index = ANY($3::int[])
             ) newest
            WHERE rn <= $4
            ORDER BY market_index, rn`,
          [input.environment, input.accountIndex, markets, LIGHTER_OPENING_FILLS_PER_MARKET],
        );
        const byMarket = new Map<number, LighterLedgerFill[]>();
        for (const row of result.rows) {
          const fill = toFill(row);
          const marketId = Number(row.market_index);
          const list = byMarket.get(marketId) ?? [];
          // An unreadable row breaks that market's chain: a null size before
          // makes the walk answer "not known" rather than skip a fill.
          list.push(fill ?? { side: "buy", baseSize: "0", positionSizeBefore: null, tradedAt: new Date(Number.NaN) });
          byMarket.set(marketId, list);
        }
        const openings = new Map<number, string>();
        for (const position of input.positions) {
          const openedAt = openedAtFromFills(position, byMarket.get(position.marketId) ?? []);
          if (openedAt !== null) openings.set(position.marketId, openedAt);
        }
        return openings;
      },
    );
  } catch (cause) {
    log.warn(
      `[lighter-position-openings-db] read failed type=${cause instanceof Error ? cause.name : typeof cause}`,
    );
    return empty;
  }
}
