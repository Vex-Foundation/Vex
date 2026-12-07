import { describe, expect, it } from "vitest";
import { mergeByBase, rankMerged } from "../../../vex-agent/market-overview/merge.js";
import { row } from "./_rows.js";

describe("mergeByBase", () => {
  it("merges one coin's markets, takes price and change from the deepest, and lists the rest deepest first", () => {
    const [btc] = mergeByBase([
      row({ venue: "okx", symbol: "BTC-USDT", base: "BTC", last: 46_800, changePct24h: 1.7, quoteVolume24h: 700_000_000 }),
      row({ venue: "binance-usdm", kind: "perp", symbol: "BTCUSDT", base: "BTC", last: 46_700, changePct24h: 1.6, quoteVolume24h: 9_000_000_000 }),
      row({ venue: "lighter", kind: "perp", symbol: "BTC", base: "BTC", quote: "USD", last: 46_594, changePct24h: 0.4, quoteVolume24h: 1_000_000_000, assetClass: "unclassified" }),
    ]);

    expect(btc).toMatchObject({
      key: "coin:BTC",
      base: "BTC",
      group: "coin",
      price: 46_700,
      changePct24h: 1.6,
      quoteVolume24h: 10_700_000_000,
      venues: ["binance-usdm", "lighter", "okx"],
    });
    expect(btc?.markets.map((m) => m.symbol)).toEqual(["BTCUSDT", "BTC", "BTC-USDT"]);
    expect(btc?.maxPriceGapPct).toBeCloseTo(((46_700 - 46_594) / 46_700) * 100, 9);
  });

  it("normalises unit multipliers so 1000PEPE and kPEPE price one PEPE", () => {
    const [pepe] = mergeByBase([
      row({ venue: "binance-usdm", kind: "perp", symbol: "1000PEPEUSDT", base: "PEPE", unitMultiplier: 1000, last: 0.0036, quoteVolume24h: 250_000_000 }),
      row({ venue: "hyperliquid", kind: "perp", symbol: "kPEPE", base: "PEPE", quote: "USD", unitMultiplier: 1000, last: 0.0036, quoteVolume24h: 19_000_000 }),
      row({ venue: "binance-spot", symbol: "PEPEUSDT", base: "PEPE", last: 0.0000036, quoteVolume24h: 90_000_000 }),
    ]);

    expect(pepe?.markets.map((m) => m.price)).toEqual([0.0000036, 0.0000036, 0.0000036]);
    expect(pepe?.maxPriceGapPct).toBeCloseTo(0, 9);
  });

  it("keeps a stock apart from a coin with the same symbol", () => {
    const merged = mergeByBase(
      [
        row({ venue: "bybit", symbol: "COINUSDT", base: "COIN", last: 0.02 }),
        row({ venue: "lighter", kind: "perp", symbol: "COIN", base: "COIN", quote: "USD", last: 250, assetClass: "stock" }),
      ],
      { includeStocks: true },
    );

    expect(merged.map((m) => [m.key, m.price])).toEqual([
      ["coin:COIN", 0.02],
      ["stock:COIN", 250],
    ]);
  });

  it("drops what the filters drop: BTC quotes and stocks unless asked", () => {
    const merged = mergeByBase([
      row({ symbol: "ETHBTC", base: "ETH", quote: "BTC" }),
      row({ symbol: "NVDA", base: "NVDA", assetClass: "stock" }),
    ]);
    expect(merged).toEqual([]);
  });

  it("flags a large gap, the sign of two assets sharing a symbol", () => {
    const [same] = mergeByBase([
      row({ venue: "okx", symbol: "ABC-USDT", base: "ABC", last: 1, quoteVolume24h: 9_000_000 }),
      row({ venue: "bybit", symbol: "ABCUSDT", base: "ABC", last: 0.25, quoteVolume24h: 2_000_000 }),
    ]);
    expect(same?.maxPriceGapPct).toBe(75);
  });
});

describe("rankMerged", () => {
  it("applies the volume floor to the merged total, not to each market", () => {
    const rows = [
      row({ venue: "okx", symbol: "X-USDT", base: "X", changePct24h: 9, quoteVolume24h: 600_000 }),
      row({ venue: "bybit", symbol: "XUSDT", base: "X", changePct24h: 8, quoteVolume24h: 500_000 }),
      row({ venue: "okx", symbol: "Y-USDT", base: "Y", changePct24h: 30, quoteVolume24h: 900_000 }),
    ];
    expect(rankMerged(rows).gainers.map((m) => m.base)).toEqual(["X"]);
  });

  it("ranks by the deepest market's change, gainers and losers apart", () => {
    const rows = [
      row({ venue: "okx", symbol: "A-USDT", base: "A", changePct24h: 50, quoteVolume24h: 2_000_000 }),
      row({ venue: "bybit", symbol: "AUSDT", base: "A", changePct24h: 5, quoteVolume24h: 20_000_000 }),
      row({ venue: "okx", symbol: "B-USDT", base: "B", changePct24h: 12, quoteVolume24h: 3_000_000 }),
      row({ venue: "okx", symbol: "C-USDT", base: "C", changePct24h: -7, quoteVolume24h: 3_000_000 }),
    ];
    const lists = rankMerged(rows);

    expect(lists.gainers.map((m) => [m.base, m.changePct24h])).toEqual([
      ["B", 12],
      ["A", 5],
    ]);
    expect(lists.losers.map((m) => m.base)).toEqual(["C"]);
  });

  it("returns at most 25 of each", () => {
    const rows = Array.from({ length: 80 }, (_, i) =>
      row({ symbol: `S${i}USDT`, base: `S${i}`, changePct24h: i - 40 + 0.5 }),
    );
    const lists = rankMerged(rows, { limit: 99 });
    expect(lists.gainers).toHaveLength(25);
    expect(lists.losers).toHaveLength(25);
  });
});
