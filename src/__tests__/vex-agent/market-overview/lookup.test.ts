import { describe, expect, it } from "vitest";
import {
  venueRows,
  venueUnavailable,
  type TickerRow,
} from "../../../lib/market-overview/ticker.js";
import type { VenuesSnapshot } from "../../../tools/cex-public/venues.js";
import { getDexScreenerTransport } from "../../../tools/dexscreener/transport.js";
import type { DexPair, SearchResponse } from "../../../tools/dexscreener/types.js";
import {
  isAddressQuery,
  lookupMarkets,
  searchPoolsWithDexScreener,
  type LookupDeps,
  type LookupPool,
  type PoolSearchAnswer,
} from "../../../vex-agent/market-overview/lookup.js";
import { row } from "./_rows.js";

const NOW = 1_765_000_000_000;
const PEPE_ETH = "0x6982508145454Ce325dDbE47a25d4ec3d2311933";
const FAKE_PEPE_BASE = "0x1111111111111111111111111111111111111111";

function pool(overrides: Partial<LookupPool> & Pick<LookupPool, "pairAddress">): LookupPool {
  return {
    chainId: "ethereum",
    dexId: "uniswap",
    tokenAddress: PEPE_ETH,
    symbol: "PEPE",
    name: "Pepe",
    quoteSymbol: "WETH",
    priceUsd: 0.0000036,
    liquidityUsd: 20_000_000,
    volume24hUsd: 5_000_000,
    ...overrides,
  };
}

function snapshot(rows: TickerRow[], down: boolean = false): VenuesSnapshot {
  return {
    answers: [
      venueRows("binance-spot", rows.filter((r) => r.venue === "binance-spot"), NOW),
      down
        ? venueUnavailable("bybit", "geo_blocked", "HTTP 403", NOW)
        : venueRows("bybit", rows.filter((r) => r.venue === "bybit"), NOW),
      venueRows("hyperliquid", rows.filter((r) => r.venue === "hyperliquid"), NOW),
    ],
    observedAt: NOW,
  };
}

function deps(rows: TickerRow[], pools: PoolSearchAnswer, down = false): LookupDeps {
  return {
    readVenues: async () => snapshot(rows, down),
    searchPools: async () => pools,
  };
}

const ROWS = [
  row({ venue: "binance-spot", symbol: "PEPEUSDT", base: "PEPE", last: 0.0000036, quoteVolume24h: 90_000_000 }),
  row({ venue: "hyperliquid", kind: "perp", symbol: "kPEPE", base: "PEPE", quote: "USD", unitMultiplier: 1000, last: 0.0036, quoteVolume24h: 19_000_000 }),
  row({ venue: "bybit", symbol: "PEPEUSDT", base: "PEPE", last: 0.0000036, quoteVolume24h: 40_000_000 }),
  row({ venue: "binance-spot", symbol: "BTCUSDT", base: "BTC", last: 46_000, quoteVolume24h: 900_000_000 }),
];

const POOLS: PoolSearchAnswer = {
  status: "ok",
  providerCapped: false,
  pools: [
    pool({ pairAddress: "0xa1" }),
    pool({ pairAddress: "0xa2", dexId: "uniswap-v2", liquidityUsd: 3_000_000, volume24hUsd: 800_000 }),
    pool({ pairAddress: "0xdust", liquidityUsd: 1_200, volume24hUsd: 100 }),
    pool({ pairAddress: "0xb1", chainId: "base", tokenAddress: FAKE_PEPE_BASE, name: "Pepe on Base", liquidityUsd: 400_000, volume24hUsd: 70_000_000 }),
    pool({ pairAddress: "0xc1", symbol: "PEPECOIN", name: "Pepecoin", tokenAddress: "0x2222222222222222222222222222222222222222" }),
  ],
};

describe("lookupMarkets by ticker", () => {
  it("lists exchange markets and the token's deep pools, deepest first, with a primary and its reason", async () => {
    const result = await lookupMarkets("pepe", deps(ROWS, POOLS));

    expect(result.symbol).toBe("PEPE");
    expect(result.exchangeMatch).toBe("symbol");
    expect(result.markets.map((m) => (m.type === "exchange" ? `${m.venue}:${m.symbol}` : `pool:${m.pairAddress}`))).toEqual([
      "binance-spot:PEPEUSDT",
      "bybit:PEPEUSDT",
      "hyperliquid:kPEPE",
      "pool:0xa1",
      "pool:0xa2",
    ]);
    expect(result.primary?.market).toMatchObject({ type: "exchange", venue: "binance-spot", symbol: "PEPEUSDT" });
    expect(result.primary?.reason).toContain("most 24 hour volume");
  });

  it("prices kPEPE per PEPE", async () => {
    const result = await lookupMarkets("PEPE", deps(ROWS, POOLS));
    const kpepe = result.markets.find((m) => m.type === "exchange" && m.symbol === "kPEPE");
    expect(kpepe?.type === "exchange" ? kpepe.price : null).toBeCloseTo(0.0000036, 12);
  });

  it("keeps dust pools out and counts them", async () => {
    const result = await lookupMarkets("PEPE", deps(ROWS, POOLS));
    expect(result.markets.some((m) => m.type === "pool" && m.pairAddress === "0xdust")).toBe(false);
    expect(result.pools).toEqual({ status: "ok", providerCapped: false, belowLiquidityFloor: 1 });
  });

  it("flags another token that uses the symbol instead of merging it", async () => {
    const result = await lookupMarkets("PEPE", deps(ROWS, POOLS));
    expect(result.sameSymbolTokens).toEqual([
      { chainId: "base", tokenAddress: FAKE_PEPE_BASE, name: "Pepe on Base", liquidityUsd: 400_000 },
    ]);
    expect(result.markets.some((m) => m.type === "pool" && m.chainId === "base")).toBe(false);
  });

  it("returns at most 8 markets and says how many more there were", async () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      row({ venue: "binance-spot", symbol: `PEPE${i}`, base: "PEPE", quoteVolume24h: 2_000_000 + i }),
    );
    const result = await lookupMarkets("PEPE", deps(many, { status: "ok", pools: [], providerCapped: false }));
    expect(result.markets).toHaveLength(8);
    expect(result.omittedMarkets).toBe(4);
  });

  it("names a venue that did not answer, instead of reading it as not listed", async () => {
    const result = await lookupMarkets("PEPE", deps(ROWS, POOLS, true));
    expect(result.venues).toContainEqual({ venue: "bybit", status: "unavailable", reason: "geo_blocked" });
    expect(result.markets.some((m) => m.type === "exchange" && m.venue === "bybit")).toBe(false);
  });

  it("still answers from the exchanges when the pool search fails", async () => {
    const result = await lookupMarkets("PEPE", deps(ROWS, { status: "unavailable", detail: "HTTP 503" }));
    expect(result.pools).toEqual({ status: "unavailable", detail: "HTTP 503" });
    expect(result.primary?.market.type).toBe("exchange");
  });

  it("chooses a pool as primary when no exchange lists the symbol", async () => {
    const result = await lookupMarkets("PEPE", deps([], POOLS));
    expect(result.primary?.market).toMatchObject({ type: "pool", pairAddress: "0xa1" });
    expect(result.primary?.reason).toContain("no exchange lists it");
  });

  it("does not let a stock contract be primary for a coin", async () => {
    const rows = [
      row({ venue: "hyperliquid", kind: "perp", symbol: "xyz:COIN", base: "COIN", quote: "USD", assetClass: "rwa", quoteVolume24h: 80_000_000 }),
      row({ venue: "bybit", symbol: "COINUSDT", base: "COIN", quoteVolume24h: 2_000_000 }),
    ];
    const result = await lookupMarkets("COIN", deps(rows, { status: "ok", pools: [], providerCapped: false }));
    expect(result.primary?.market).toMatchObject({ venue: "bybit" });
    expect(result.markets[0]).toMatchObject({ venue: "hyperliquid", assetClass: "rwa" });
  });

  it("answers nothing found with no primary", async () => {
    const result = await lookupMarkets("NOPE", deps(ROWS, { status: "ok", pools: [], providerCapped: false }));
    expect(result).toMatchObject({ symbol: null, markets: [], primary: null, omittedMarkets: 0 });
  });
});

describe("lookupMarkets by name and by address", () => {
  it("settles a name on the symbol of its deepest pool", async () => {
    const result = await lookupMarkets("Pepecoin", deps(ROWS, POOLS));
    expect(result.symbol).toBe("PEPECOIN");
    expect(result.markets.map((m) => m.type === "pool" && m.pairAddress)).toEqual(["0xc1"]);
  });

  it("lists only the queried token's pools on an address query, and its exchange markets by symbol", async () => {
    const result = await lookupMarkets(FAKE_PEPE_BASE, deps(ROWS, POOLS));

    expect(result.queryKind).toBe("address");
    expect(result.symbol).toBe("PEPE");
    expect(result.markets.filter((m) => m.type === "pool").map((m) => m.type === "pool" && m.pairAddress)).toEqual(["0xb1"]);
    expect(result.sameSymbolTokens.map((t) => t.tokenAddress)).toEqual([PEPE_ETH]);
  });

  it("matches an EVM address in any case", async () => {
    const result = await lookupMarkets(PEPE_ETH.toLowerCase(), deps(ROWS, POOLS));
    expect(result.markets.filter((m) => m.type === "pool")).toHaveLength(2);
  });

  it.each([
    [PEPE_ETH, true],
    ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", true],
    ["PEPE", false],
    ["0x1234", false],
  ])("reads %s as an address: %s", (query, expected) => {
    expect(isAddressQuery(query)).toBe(expected);
  });
});

describe("searchPoolsWithDexScreener", () => {
  function publicPair(overrides: Partial<DexPair> = {}): DexPair {
    return {
      chainId: "ethereum",
      dexId: "uniswap",
      url: "https://dexscreener.com/ethereum/0xa1",
      pairAddress: "0xa1",
      labels: null,
      baseToken: { address: PEPE_ETH, name: "Pepe\u200b", symbol: "PEPE" },
      quoteToken: { address: null, name: "Wrapped Ether", symbol: "WETH" },
      priceNative: "0.000000001",
      priceUsd: "0.0000036",
      txns: {},
      volume: { h24: 5_000_000 },
      priceChange: null,
      liquidity: { usd: 20_000_000, base: 1, quote: 1 },
      fdv: null,
      marketCap: null,
      pairCreatedAt: null,
      info: null,
      boosts: null,
      ...overrides,
    };
  }

  it("answers from the public search when the site bridge is not mounted", async () => {
    const asked: string[] = [];
    const publicSearch = async (query: string): Promise<SearchResponse> => {
      asked.push(query);
      return { schemaVersion: "1.0.0", pairs: [publicPair(), publicPair({ pairAddress: "0xa2", liquidity: null })] };
    };
    // The default transport in a process without the desktop app's bridge
    // refuses the site host before any request leaves.
    const answer = await searchPoolsWithDexScreener("PEPE", getDexScreenerTransport(), undefined, publicSearch);

    expect(asked).toEqual(["PEPE"]);
    expect(answer).toEqual({
      status: "ok",
      providerCapped: false,
      pools: [
        {
          chainId: "ethereum", dexId: "uniswap", pairAddress: "0xa1", tokenAddress: PEPE_ETH, symbol: "PEPE", name: "Pepe",
          quoteSymbol: "WETH", priceUsd: 0.0000036, liquidityUsd: 20_000_000, volume24hUsd: 5_000_000,
        },
        {
          chainId: "ethereum", dexId: "uniswap", pairAddress: "0xa2", tokenAddress: PEPE_ETH, symbol: "PEPE", name: "Pepe",
          quoteSymbol: "WETH", priceUsd: 0.0000036, liquidityUsd: null, volume24hUsd: 5_000_000,
        },
      ],
    });
  });

  it("reports a full public window as capped", async () => {
    const publicSearch = async (): Promise<SearchResponse> => ({
      schemaVersion: "1.0.0",
      pairs: Array.from({ length: 30 }, (_, i) => publicPair({ pairAddress: `0x${i}` })),
    });
    const answer = await searchPoolsWithDexScreener("PEPE", getDexScreenerTransport(), undefined, publicSearch);
    expect(answer).toMatchObject({ status: "ok", providerCapped: true });
  });

  it("is unavailable, naming both failures, when neither search answers", async () => {
    const publicSearch = async (): Promise<SearchResponse> => {
      throw new Error("HTTP 503");
    };
    const answer = await searchPoolsWithDexScreener("PEPE", getDexScreenerTransport(), undefined, publicSearch);
    expect(answer.status).toBe("unavailable");
    expect(answer.status === "unavailable" ? answer.detail : "").toMatch(/^site search: .*; public search: HTTP 503$/);
  });
});
