import { describe, expect, it } from "vitest";
import { venueRows, venueUnavailable } from "../../../../../lib/market-overview/ticker.js";
import { lookupResultSchema } from "../../../../../lib/market-overview/result-schema.js";
import type { LookupDeps, PoolSearchAnswer } from "../../../../../vex-agent/market-overview/lookup.js";
import { marketLookupHandler } from "../../../../../vex-agent/tools/protocols/market/handlers/lookup.js";
import { MARKET_HANDLERS } from "../../../../../vex-agent/tools/protocols/market/handlers.js";
import { row } from "../../../market-overview/_rows.js";

const NOW = 1_765_000_000_000;
const PEPE_ETH = "0x6982508145454Ce325dDbE47a25d4ec3d2311933";

const POOLS: PoolSearchAnswer = {
  status: "ok",
  providerCapped: false,
  pools: [
    {
      chainId: "ethereum", dexId: "uniswap", pairAddress: "0xa1", tokenAddress: PEPE_ETH, symbol: "PEPE", name: "Pepe",
      quoteSymbol: "WETH", priceUsd: 0.0000036, liquidityUsd: 20_000_000, volume24hUsd: 5_000_000,
    },
    {
      chainId: "base", dexId: "aerodrome", pairAddress: "0xb1", tokenAddress: "0x1111111111111111111111111111111111111111",
      symbol: "PEPE", name: "Pepe on Base", quoteSymbol: "WETH", priceUsd: 0.000001, liquidityUsd: 400_000, volume24hUsd: 10_000,
    },
  ],
};

function deps(bybitDown = false, pools: PoolSearchAnswer = POOLS) {
  const searched: string[] = [];
  const value: LookupDeps = {
    readVenues: async () => ({
      answers: [
        venueRows("binance-spot", [row({ venue: "binance-spot", symbol: "PEPEUSDT", base: "PEPE", last: 0.0000036, quoteVolume24h: 90_000_000 })], NOW),
        bybitDown
          ? venueUnavailable("bybit", "geo_blocked", "HTTP 403", NOW)
          : venueRows("bybit", [row({ venue: "bybit", symbol: "PEPEUSDT", base: "PEPE", last: 0.0000036, quoteVolume24h: 40_000_000 })], NOW),
      ],
      observedAt: NOW,
    }),
    searchPools: async (q) => {
      searched.push(q);
      return pools;
    },
  };
  return { value, searched };
}

describe("market.lookup", () => {
  it("answers where a coin trades, with a primary market and the same-symbol warning", async () => {
    const d = deps();
    const result = await marketLookupHandler({ query: "  pepe " }, d.value);
    const data = lookupResultSchema.passthrough().parse(result.data);

    expect(d.searched).toEqual(["pepe"]);
    expect(data.markets.map((m) => (m.type === "exchange" ? m.venue : m.pairAddress))).toEqual(["binance-spot", "bybit", "0xa1"]);
    expect(data.primary?.market).toMatchObject({ type: "exchange", venue: "binance-spot" });
    expect(data.sameSymbolTokens.map((t) => t.chainId)).toEqual(["base"]);
    expect(String((result.data as Record<string, unknown>).notes)).toContain("NOT merged");
  });

  it("says a blocked exchange was not checked, rather than that the coin is not listed there", async () => {
    const result = await marketLookupHandler({ query: "PEPE" }, deps(true).value);
    const data = lookupResultSchema.passthrough().parse(result.data);

    expect(data.venues).toContainEqual({ venue: "bybit", status: "unavailable", reason: "geo_blocked" });
    expect(String((result.data as Record<string, unknown>).notes)).toContain("bybit (geo_blocked)");
  });

  it("notes a pool search that failed and still answers from the exchanges", async () => {
    const result = await marketLookupHandler({ query: "PEPE" }, deps(false, { status: "unavailable", detail: "HTTP 503" }).value);
    const data = lookupResultSchema.passthrough().parse(result.data);
    expect(data.pools).toEqual({ status: "unavailable", detail: "HTTP 503" });
    expect(data.primary?.market.type).toBe("exchange");
    expect(String((result.data as Record<string, unknown>).notes)).toContain("pool search did not answer");
  });

  it("applies a caller's liquidity floor", async () => {
    const result = await marketLookupHandler({ query: "PEPE", minLiquidityUsd: 30_000_000 }, deps().value);
    const data = lookupResultSchema.passthrough().parse(result.data);
    expect(data.markets.some((m) => m.type === "pool")).toBe(false);
    // Both PEPE-symbol pools sit under a 30M floor, the Base one too.
    expect(data.pools).toMatchObject({ status: "ok", belowLiquidityFloor: 2 });
  });

  it.each([
    [{}, '"query" is required'],
    [{ query: "   " }, '"query" is required'],
    [{ query: "x".repeat(129) }, '"query" must be at most 128 characters'],
    [{ query: "PEPE", minLiquidityUsd: -1 }, '"minLiquidityUsd" must be a number of 0 or more'],
  ])("refuses %o before reading anything", async (params, message) => {
    const d = deps();
    const result = await marketLookupHandler(params, d.value);
    expect(result.success).toBe(false);
    expect(result.output).toContain(message);
    expect(d.searched).toEqual([]);
  });

  it("is registered for every market tool", () => {
    expect(Object.keys(MARKET_HANDLERS).sort()).toEqual(["market.heatmap", "market.lookup", "market.topMovers"]);
  });
});
