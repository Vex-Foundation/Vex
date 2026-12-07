import type { TickerRow } from "../../../lib/market-overview/ticker.js";

/** A ticker row for table tests; every field can be overridden. */
export function row(overrides: Partial<TickerRow> & Pick<TickerRow, "symbol">): TickerRow {
  return {
    venue: "binance-spot",
    kind: "spot",
    base: overrides.symbol,
    quote: "USDT",
    unitMultiplier: 1,
    last: 1,
    changePct24h: 0,
    quoteVolume24h: 5_000_000,
    window: "rolling_24h",
    assetClass: "crypto",
    observedAt: 1_765_000_000_000,
    ...overrides,
  };
}
