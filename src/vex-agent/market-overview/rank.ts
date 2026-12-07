/**
 * Movers on one venue: which rows may rank, and the gainers and losers.
 *
 * Pure functions over ticker rows (`src/lib/market-overview/ticker.ts`). The
 * same filters feed the merged list (`merge.ts`) and the heatmap
 * (`heatmap.ts`), so all three agree on what counts as a market.
 *
 * The filters, each one a guard against a move that is not real:
 *
 *  - USD-LIKE QUOTES ONLY. A pair quoted in BTC moves with BTC, and its
 *    percent cannot sit in one list with dollar pairs.
 *  - A VOLUME FLOOR, 1M of quote volume by default. Thin pairs print the
 *    biggest percentages on the least money.
 *  - ACTIVE PAIRS ONLY: a price, some volume and a finite change. The clients
 *    already drop halted and delisted listings; this drops what is left with
 *    nothing traded.
 *  - STOCKS AND OTHER REAL-WORLD CONTRACTS ONLY WHEN ASKED FOR. Outside
 *    their market's hours they can show a move that happened while the
 *    market was shut.
 */

import type { TickerRow } from "../../lib/market-overview/ticker.js";

/** Quotes that track the US dollar closely enough to rank together. */
export const USD_LIKE_QUOTES: readonly string[] = [
  "USD",
  "USDT",
  "USDC",
  "FDUSD",
  "USDE",
  "USD1",
  "USDG",
  "DAI",
];

export const DEFAULT_MIN_QUOTE_VOLUME = 1_000_000;
export const MAX_MOVERS = 25;

export interface MoverFilter {
  /** Quotes allowed; USD-like quotes when omitted. */
  readonly quotes?: readonly string[];
  /** Least 24 hour quote volume; 1M when omitted. */
  readonly minQuoteVolume?: number;
  /** Let stock and other real-world contracts in. Off by default. */
  readonly includeStocks?: boolean;
}

export interface MoverLists {
  readonly gainers: readonly TickerRow[];
  readonly losers: readonly TickerRow[];
}

export function isActive(row: TickerRow): boolean {
  return row.last > 0 && row.quoteVolume24h > 0 && Number.isFinite(row.changePct24h);
}

export function isStockLike(row: TickerRow): boolean {
  return row.assetClass === "stock" || row.assetClass === "rwa";
}

export function filterRows(rows: readonly TickerRow[], filter: MoverFilter = {}): TickerRow[] {
  const quotes = new Set((filter.quotes ?? USD_LIKE_QUOTES).map((q) => q.toUpperCase()));
  const minVolume = filter.minQuoteVolume ?? DEFAULT_MIN_QUOTE_VOLUME;
  return rows.filter(
    (row) =>
      isActive(row) &&
      quotes.has(row.quote.toUpperCase()) &&
      row.quoteVolume24h >= minVolume &&
      (filter.includeStocks === true || !isStockLike(row)),
  );
}

/** Bigger moves first; on a tie, the deeper market; then the symbol. */
function byMove(direction: 1 | -1) {
  return (a: TickerRow, b: TickerRow): number =>
    direction * (b.changePct24h - a.changePct24h) ||
    b.quoteVolume24h - a.quoteVolume24h ||
    a.symbol.localeCompare(b.symbol);
}

export function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return MAX_MOVERS;
  return Math.min(MAX_MOVERS, Math.max(1, Math.floor(limit)));
}

/**
 * The gainers (up the most) and the losers (down the most) on one venue,
 * at most 25 each. A row that did not move is in neither list.
 */
export function rankMovers(
  rows: readonly TickerRow[],
  options: MoverFilter & { readonly limit?: number } = {},
): MoverLists {
  const limit = clampLimit(options.limit);
  const eligible = filterRows(rows, options);
  return {
    gainers: eligible.filter((r) => r.changePct24h > 0).sort(byMove(1)).slice(0, limit),
    losers: eligible.filter((r) => r.changePct24h < 0).sort(byMove(-1)).slice(0, limit),
  };
}
