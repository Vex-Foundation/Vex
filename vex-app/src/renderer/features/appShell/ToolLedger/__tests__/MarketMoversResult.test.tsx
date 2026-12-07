/**
 * The top movers card: the fail-closed reader over a `market.topMovers` act,
 * and what the card shows. The figures below are taken from the live run of
 * 2026-12-07 16:50 UTC recorded in `src/tools/cex-public/CexPublic.md`,
 * abridged to two rows a side; the object is written here, not captured.
 */

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ToolCallActView } from "../../transcriptRowModel/act-ledger.js";
import { MarketMoversResult, readMarketMoversResult } from "../MarketMoversResult.js";

const AT = Date.UTC(2026, 11, 7, 16, 50);

function row(base: string, venue: "hyperliquid" | "lighter", symbol: string, price: number, change: number, volume: number) {
  return {
    base,
    venue,
    symbol,
    kind: "perp",
    quote: "USD",
    assetClass: "crypto",
    price,
    changePct24h: change,
    quoteVolume24h: volume,
    otherVenues: [],
    maxPriceGapPct: 0,
    observedAt: AT,
  };
}

const RESULT = {
  scope: "merged",
  includeStocks: false,
  minVolume24h: 1_000_000,
  gainers: [row("ZETA", "hyperliquid", "ZETA", 0.0871, 36.3, 4_200_000), row("AZTEC", "hyperliquid", "AZTEC", 0.0412, 33.97, 2_900_000)],
  losers: [row("STRK", "hyperliquid", "STRK", 0.0874, -17.65, 6_100_000), row("SNDK", "lighter", "SNDK", 51.2, -15.44, 1_300_000)],
  venues: [
    { venue: "binance-spot", status: "unavailable", reason: "network", detail: "the venue could not be reached", observedAt: AT },
    { venue: "bybit", status: "unavailable", reason: "network", detail: "the venue could not be reached", observedAt: AT },
    { venue: "lighter", status: "ok", observedAt: AT },
    { venue: "hyperliquid", status: "ok", observedAt: AT },
  ],
  observedAt: AT,
  window: "24 hour figures as each venue defines them.",
} as const;

function act(overrides: Partial<ToolCallActView> = {}): ToolCallActView {
  return {
    toolCallId: "call-1",
    toolName: "market.topMovers",
    toolArgs: "{}",
    output: JSON.stringify(RESULT),
    success: true,
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("readMarketMoversResult", () => {
  it("accepts an accepted market.topMovers act whose output parses with the shared contract", () => {
    expect(readMarketMoversResult(act())).toMatchObject({ scope: "merged", gainers: [{ base: "ZETA" }, { base: "AZTEC" }] });
  });

  it("fails closed on another tool, an unaccepted act, an oversized or malformed output, and schema drift", () => {
    expect(readMarketMoversResult(act({ toolName: "market.heatmap" }))).toBeNull();
    expect(readMarketMoversResult(act({ success: false }))).toBeNull();
    expect(readMarketMoversResult(act({ success: null }))).toBeNull();
    expect(readMarketMoversResult(act({ output: null }))).toBeNull();
    expect(readMarketMoversResult(act({ output: `${JSON.stringify(RESULT)}${" ".repeat(20_001)}` }))).toBeNull();
    expect(readMarketMoversResult(act({ output: "{not json" }))).toBeNull();
    expect(readMarketMoversResult(act({ output: JSON.stringify({ ...RESULT, extra: 1 }) }))).toBeNull();
    expect(readMarketMoversResult(act({ output: JSON.stringify({ ...RESULT, observedAt: "now" }) }))).toBeNull();
  });
});

describe("MarketMoversResult", () => {
  it("lists the gainers and losers with the tool's own figures, and names each venue that did not answer", () => {
    const parsed = readMarketMoversResult(act());
    if (parsed === null) throw new Error("the fixture must parse");
    render(<MarketMoversResult result={parsed} />);
    const card = screen.getByText("Across exchanges, merged by asset · 24h movers").closest("[data-vex-area='market-movers-result']");
    expect(card).not.toBeNull();
    const gainers = within(screen.getByRole("region", { name: "Gainers" })).getAllByRole("listitem");
    expect(gainers.map((li) => li.textContent)).toEqual([expect.stringContaining("ZETA"), expect.stringContaining("AZTEC")]);
    expect(gainers[0]?.textContent).toContain("+36.30%");
    const losers = within(screen.getByRole("region", { name: "Losers" })).getAllByRole("listitem");
    expect(losers[1]?.textContent).toContain("SNDK");
    expect(losers[1]?.textContent).toContain("Lighter");
    expect(losers[1]?.textContent).toContain("-15.44%");
    const venues = document.querySelector("[data-vex-area='market-card-venues']");
    expect(venues?.textContent).toContain("Binance spot");
    expect(venues?.textContent).toContain("Bybit");
    expect(venues?.textContent).not.toContain("Lighter");
  });

  it("says so when a side is empty", () => {
    const parsed = readMarketMoversResult(act({ output: JSON.stringify({ ...RESULT, losers: [], venues: [] }) }));
    if (parsed === null) throw new Error("the fixture must parse");
    render(<MarketMoversResult result={parsed} />);
    expect(within(screen.getByRole("region", { name: "Losers" })).getByText("None passed the filters.")).toBeTruthy();
    expect(document.querySelector("[data-vex-area='market-card-venues']")).toBeNull();
  });
});
