/**
 * One list across venues: rows merged by base asset.
 *
 * Venues each list the same coin, often more than once (spot and perp, USDT
 * and USDC). The merge:
 *
 *  - groups the rows that pass the mover filters by base asset, so `PEPE`
 *    spot, `1000PEPEUSDT` and `kPEPE` are one entry;
 *  - normalises unit multipliers, so every price is for ONE unit of the asset;
 *  - takes the price and the 24 hour change from the DEEPEST market, the one
 *    with the most quote volume, where a move is hardest to fake;
 *  - lists every other market, deepest first, with its own figures;
 *  - keeps stock and other real-world contracts apart from coins that share
 *    the symbol, so a `COIN` token never merges with Coinbase stock.
 *
 * `maxPriceGapPct` is how far the furthest market's price sits from the
 * deepest one. A large gap usually means two different assets share a symbol,
 * and a reader should see that before trusting the merged change.
 *
 * The volume floor is applied to the merged total, not to each market, so a
 * coin traded thinly on every venue but heavily across them still ranks.
 */

import type { MarketKind, MarketVenue, TickerRow } from "../../lib/market-overview/ticker.js";
import {
  DEFAULT_MIN_QUOTE_VOLUME,
  clampLimit,
  filterRows,
  isStockLike,
  type MoverFilter,
} from "./rank.js";

export type MergedGroup = "coin" | "stock";

export interface MergedMarketLeg {
  readonly venue: MarketVenue;
  readonly kind: MarketKind;
  readonly symbol: string;
  readonly quote: string;
  /** Price of ONE unit of the asset. */
  readonly price: number;
  readonly changePct24h: number;
  readonly quoteVolume24h: number;
  readonly observedAt: number;
}

export interface MergedMarket {
  readonly key: string;
  readonly base: string;
  readonly group: MergedGroup;
  /** Price of one unit, from the deepest market. */
  readonly price: number;
  /** The deepest market's 24 hour change. */
  readonly changePct24h: number;
  /** All markets' quote volume together. */
  readonly quoteVolume24h: number;
  /** Every market, deepest first; the first is where the change came from. */
  readonly markets: readonly MergedMarketLeg[];
  /** The distinct venues, in the order of their deepest market. */
  readonly venues: readonly MarketVenue[];
  readonly maxPriceGapPct: number;
}

function legOf(row: TickerRow): MergedMarketLeg {
  return {
    venue: row.venue,
    kind: row.kind,
    symbol: row.symbol,
    quote: row.quote,
    price: row.last / row.unitMultiplier,
    changePct24h: row.changePct24h,
    quoteVolume24h: row.quoteVolume24h,
    observedAt: row.observedAt,
  };
}

export function mergeByBase(
  rows: readonly TickerRow[],
  filter: Omit<MoverFilter, "minQuoteVolume"> = {},
): MergedMarket[] {
  const groups = new Map<string, { base: string; group: MergedGroup; rows: TickerRow[] }>();
  for (const r of filterRows(rows, { ...filter, minQuoteVolume: 0 })) {
    const group: MergedGroup = isStockLike(r) ? "stock" : "coin";
    const base = r.base.toUpperCase();
    const key = `${group}:${base}`;
    const entry = groups.get(key) ?? { base, group, rows: [] };
    entry.rows.push(r);
    groups.set(key, entry);
  }

  const merged: MergedMarket[] = [];
  for (const [key, entry] of groups) {
    const markets = entry.rows
      .map(legOf)
      .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h || a.venue.localeCompare(b.venue));
    const deepest = markets[0];
    if (deepest === undefined) continue;
    const venues: MarketVenue[] = [];
    for (const m of markets) if (!venues.includes(m.venue)) venues.push(m.venue);
    merged.push({
      key,
      base: entry.base,
      group: entry.group,
      price: deepest.price,
      changePct24h: deepest.changePct24h,
      quoteVolume24h: markets.reduce((sum, m) => sum + m.quoteVolume24h, 0),
      markets,
      venues,
      maxPriceGapPct: Math.max(
        ...markets.map((m) => Math.abs(m.price / deepest.price - 1) * 100),
      ),
    });
  }
  return merged;
}

export interface MergedMoverLists {
  readonly gainers: readonly MergedMarket[];
  readonly losers: readonly MergedMarket[];
}

function byMove(direction: 1 | -1) {
  return (a: MergedMarket, b: MergedMarket): number =>
    direction * (b.changePct24h - a.changePct24h) ||
    b.quoteVolume24h - a.quoteVolume24h ||
    a.key.localeCompare(b.key);
}

/** Gainers and losers across venues, at most 25 each. */
export function rankMerged(
  rows: readonly TickerRow[],
  options: MoverFilter & { readonly limit?: number } = {},
): MergedMoverLists {
  const limit = clampLimit(options.limit);
  const floor = options.minQuoteVolume ?? DEFAULT_MIN_QUOTE_VOLUME;
  const eligible = mergeByBase(rows, options).filter((m) => m.quoteVolume24h >= floor);
  return {
    gainers: eligible.filter((m) => m.changePct24h > 0).sort(byMove(1)).slice(0, limit),
    losers: eligible.filter((m) => m.changePct24h < 0).sort(byMove(-1)).slice(0, limit),
  };
}
