import { describe, expect, it } from "vitest";
import {
  clampLimit,
  filterRows,
  rankMovers,
} from "../../../vex-agent/market-overview/rank.js";
import { row } from "./_rows.js";

describe("filterRows", () => {
  it.each([
    ["a USDT pair with volume", row({ symbol: "A" }), true],
    ["a USD perp", row({ symbol: "A", quote: "USD", kind: "perp" }), true],
    ["a USDC pair, any case", row({ symbol: "A", quote: "usdc" }), true],
    ["a BTC-quoted pair", row({ symbol: "A", quote: "BTC" }), false],
    ["a pair under 1M of volume", row({ symbol: "A", quoteVolume24h: 999_999 }), false],
    ["a pair at exactly 1M", row({ symbol: "A", quoteVolume24h: 1_000_000 }), true],
    ["a stock contract", row({ symbol: "NVDA", assetClass: "stock" }), false],
    ["a real-world contract", row({ symbol: "xyz:GOLD", assetClass: "rwa" }), false],
    ["an unclassified Lighter perp", row({ symbol: "BTC", assetClass: "unclassified" }), true],
    ["a pair with no change figure", row({ symbol: "A", changePct24h: Number.NaN }), false],
  ])("%s: %s", (_label, input, kept) => {
    expect(filterRows([input])).toHaveLength(kept ? 1 : 0);
  });

  it("lets stocks in when asked", () => {
    const stock = row({ symbol: "NVDA", assetClass: "stock" });
    const rwa = row({ symbol: "xyz:GOLD", assetClass: "rwa" });
    expect(filterRows([stock, rwa], { includeStocks: true })).toEqual([stock, rwa]);
  });

  it("honours a quote set and a volume floor given by the caller", () => {
    const btcPair = row({ symbol: "ETHBTC", quote: "BTC", quoteVolume24h: 10 });
    expect(filterRows([btcPair], { quotes: ["BTC"], minQuoteVolume: 1 })).toEqual([btcPair]);
  });
});

describe("rankMovers", () => {
  const rows = [
    row({ symbol: "UP5", changePct24h: 5 }),
    row({ symbol: "UP20", changePct24h: 20 }),
    row({ symbol: "UP20DEEP", changePct24h: 20, quoteVolume24h: 50_000_000 }),
    row({ symbol: "DOWN3", changePct24h: -3 }),
    row({ symbol: "DOWN40", changePct24h: -40 }),
    row({ symbol: "FLAT", changePct24h: 0 }),
    row({ symbol: "THIN", changePct24h: 300, quoteVolume24h: 10_000 }),
    row({ symbol: "STOCK", changePct24h: 90, assetClass: "stock" }),
  ];

  it("ranks gainers biggest first and losers most negative first", () => {
    const lists = rankMovers(rows);
    expect(lists.gainers.map((r) => r.symbol)).toEqual(["UP20DEEP", "UP20", "UP5"]);
    expect(lists.losers.map((r) => r.symbol)).toEqual(["DOWN40", "DOWN3"]);
  });

  it("leaves a row that did not move out of both lists", () => {
    const lists = rankMovers(rows);
    expect([...lists.gainers, ...lists.losers].some((r) => r.symbol === "FLAT")).toBe(false);
  });

  it("keeps thin pairs and stocks out by default", () => {
    const symbols = rankMovers(rows).gainers.map((r) => r.symbol);
    expect(symbols).not.toContain("THIN");
    expect(symbols).not.toContain("STOCK");
    expect(rankMovers(rows, { includeStocks: true }).gainers[0]?.symbol).toBe("STOCK");
  });

  it("returns at most 25 of each, whatever the caller asks for", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      row({ symbol: `S${i}`, changePct24h: i - 30 + 0.5 }),
    );
    const lists = rankMovers(many, { limit: 100 });
    expect(lists.gainers).toHaveLength(25);
    expect(lists.losers).toHaveLength(25);
    expect(rankMovers(many, { limit: 3 }).gainers.map((r) => r.symbol)).toEqual(["S59", "S58", "S57"]);
  });

  it.each([
    [undefined, 25],
    [0, 1],
    [-5, 1],
    [7.9, 7],
    [26, 25],
    [Number.NaN, 25],
  ])("clamps a limit of %s to %i", (input, expected) => {
    expect(clampLimit(input)).toBe(expected);
  });
});
