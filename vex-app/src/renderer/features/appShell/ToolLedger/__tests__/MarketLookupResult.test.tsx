/**
 * The where-it-trades card: the fail-closed reader over a `market.lookup` act,
 * and what the card shows. The markets are those of the PEPE lookup in the
 * live run of 2026-12-07 16:50 UTC recorded in
 * `src/tools/cex-public/CexPublic.md`, abridged; the object is written here,
 * not captured, and the same-symbol token addresses are made up.
 */

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ToolCallActView } from "../../transcriptRowModel/act-ledger.js";
import { MarketLookupResult, readMarketLookupResult } from "../MarketLookupResult.js";

const AT = Date.UTC(2026, 11, 7, 16, 50);

const KPEPE = {
  type: "exchange",
  venue: "hyperliquid",
  kind: "perp",
  symbol: "kPEPE",
  base: "PEPE",
  quote: "USD",
  assetClass: "crypto",
  price: 0.000003612,
  changePct24h: 1.46,
  volume24hUsd: 16_444_220,
  observedAt: AT,
} as const;

const RESULT = {
  query: "PEPE",
  queryKind: "text",
  symbol: "PEPE",
  exchangeMatch: "symbol",
  markets: [
    KPEPE,
    { ...KPEPE, venue: "lighter", symbol: "1000PEPE", price: 0.000003608, changePct24h: 1.2, volume24hUsd: 3_100_000 },
    {
      type: "pool",
      chainId: "ethereum",
      dexId: "uniswap",
      pairAddress: "0xA43fe16908251ee70EF74718545e4FE6C5cCEc9f",
      tokenAddress: "0x6982508145454Ce325dDbE47a25d4ec3d2311933",
      symbol: "PEPE",
      name: "Pepe",
      quoteSymbol: "WETH",
      priceUsd: 0.0000036,
      liquidityUsd: 21_833_302,
      volume24hUsd: 5_000_000,
    },
  ],
  omittedMarkets: 0,
  primary: { market: KPEPE, reason: "the most 24 hour volume of the exchange markets found (hyperliquid kPEPE)" },
  sameSymbolTokens: Array.from({ length: 4 }, (_, i) => ({
    chainId: "base",
    tokenAddress: `0x${String(i + 1).repeat(40)}`,
    name: `Pepe copy ${String(i + 1)}`,
    liquidityUsd: 400_000,
  })),
  venues: [
    { venue: "bybit", status: "unavailable", reason: "network" },
    { venue: "hyperliquid", status: "ok" },
  ],
  pools: { status: "ok", providerCapped: true, belowLiquidityFloor: 4 },
} as const;

function act(overrides: Partial<ToolCallActView> = {}): ToolCallActView {
  return {
    toolCallId: "call-3",
    toolName: "market.lookup",
    toolArgs: "{\"query\":\"PEPE\"}",
    output: JSON.stringify(RESULT),
    success: true,
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("readMarketLookupResult", () => {
  it("accepts an accepted market.lookup act whose output parses with the shared contract", () => {
    expect(readMarketLookupResult(act())).toMatchObject({ symbol: "PEPE", markets: [{ symbol: "kPEPE" }, {}, {}] });
  });

  it("fails closed on another tool, an unaccepted act, an oversized or malformed output, and schema drift", () => {
    expect(readMarketLookupResult(act({ toolName: "dexscreener.search" }))).toBeNull();
    expect(readMarketLookupResult(act({ success: false }))).toBeNull();
    expect(readMarketLookupResult(act({ output: null }))).toBeNull();
    expect(readMarketLookupResult(act({ output: `${JSON.stringify(RESULT)}${" ".repeat(20_001)}` }))).toBeNull();
    expect(readMarketLookupResult(act({ output: "{not json" }))).toBeNull();
    expect(readMarketLookupResult(act({ output: JSON.stringify({ ...RESULT, extra: 1 }) }))).toBeNull();
    expect(readMarketLookupResult(act({ output: JSON.stringify({ ...RESULT, markets: [{ ...KPEPE, type: "otc" }] }) }))).toBeNull();
  });
});

describe("MarketLookupResult", () => {
  it("shows the primary market and why, every market found, same-symbol tokens apart, and the missing venue", () => {
    const parsed = readMarketLookupResult(act());
    if (parsed === null) throw new Error("the fixture must parse");
    render(<MarketLookupResult result={parsed} />);
    expect(document.querySelector("[data-vex-area='market-lookup-primary']")?.textContent).toBe(
      "Primary: Hyperliquid kPEPE, the most 24 hour volume of the exchange markets found (hyperliquid kPEPE).",
    );
    const markets = Array.from(document.querySelectorAll("[data-vex-area='market-lookup-market']"));
    expect(markets.map((m) => m.getAttribute("data-type"))).toEqual(["exchange", "exchange", "pool"]);
    expect(markets[1]?.textContent).toContain("Lighter 1000PEPE");
    expect(markets[2]?.textContent).toContain("uniswap on ethereum, PEPE/WETH");
    expect(markets[2]?.textContent).toContain("$21.8M liquidity");
    const same = document.querySelector("[data-vex-area='market-lookup-same-symbol']")?.textContent ?? "";
    expect(same).toContain("4 other tokens use this symbol");
    expect(same).toContain("Pepe copy 1 on base");
    expect(same).not.toContain("Pepe copy 4");
    expect(same).toContain(", and more. Check the address before you trade.");
    expect(document.querySelector("[data-vex-area='market-card-venues']")?.textContent).toContain("Bybit");
    expect(document.querySelector("[data-vex-area='market-lookup-pools-down']")).toBeNull();
    expect(document.querySelector("[data-trade]")).toBeNull();
  });

  it("says when the pool search did not answer", () => {
    const parsed = readMarketLookupResult(
      act({ output: JSON.stringify({ ...RESULT, pools: { status: "unavailable", detail: "site search: timeout; public search: timeout" } }) }),
    );
    if (parsed === null) throw new Error("the fixture must parse");
    render(<MarketLookupResult result={parsed} />);
    expect(document.querySelector("[data-vex-area='market-lookup-pools-down']")?.textContent).toContain("did not answer");
  });
});
