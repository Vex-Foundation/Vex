/**
 * The heatmap card: the fail-closed reader over a `market.heatmap` act, and
 * what the card shows. The breadth and the leading shares are taken from the
 * live run of 2026-12-07 16:50 UTC recorded in
 * `src/tools/cex-public/CexPublic.md`; the object is written here, not
 * captured, and the filler cells are made up to pass the twelve-row cap.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ToolCallActView } from "../../transcriptRowModel/act-ledger.js";
import { MarketHeatmapResult, readMarketHeatmapResult } from "../MarketHeatmapResult.js";

const AT = Date.UTC(2026, 11, 7, 16, 50);

function cell(base: string, change: number, volume: number, weight: number) {
  return {
    base,
    venue: "hyperliquid",
    symbol: base,
    kind: "perp",
    quote: "USD",
    assetClass: "crypto",
    price: 1,
    changePct24h: change,
    quoteVolume24h: volume,
    otherVenues: ["lighter"],
    maxPriceGapPct: 0.05,
    observedAt: AT,
    weight,
  };
}

const LEADERS = [
  cell("BTC", 0.61, 3_190_000_000, 0.638),
  cell("ETH", -0.42, 875_000_000, 0.175),
  cell("HYPE", -6.27, 295_000_000, 0.059),
];
const FILLER = Array.from({ length: 11 }, (_, i) => cell(`C${String(i)}`, -1, 10_000_000, 0.002));

const RESULT = {
  scope: "merged",
  includeStocks: false,
  minVolume24h: 1_000_000,
  cells: [...LEADERS, ...FILLER],
  breadth: { up: 5, down: 25, flat: 0, volumeWeightedChangePct: -0.345, totalQuoteVolume24h: 5_000_000_000 },
  venues: [
    { venue: "okx", status: "unavailable", reason: "network", observedAt: AT },
    { venue: "hyperliquid", status: "ok", observedAt: AT },
  ],
  observedAt: AT,
  window: "24 hour figures as each venue defines them.",
} as const;

function act(overrides: Partial<ToolCallActView> = {}): ToolCallActView {
  return {
    toolCallId: "call-2",
    toolName: "market.heatmap",
    toolArgs: "{}",
    output: JSON.stringify(RESULT),
    success: true,
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("readMarketHeatmapResult", () => {
  it("accepts an accepted market.heatmap act whose output parses with the shared contract", () => {
    expect(readMarketHeatmapResult(act())).toMatchObject({ scope: "merged", breadth: { up: 5, down: 25 } });
  });

  it("fails closed on another tool, an unaccepted act, an oversized or malformed output, and schema drift", () => {
    expect(readMarketHeatmapResult(act({ toolName: "market.topMovers" }))).toBeNull();
    expect(readMarketHeatmapResult(act({ success: false }))).toBeNull();
    expect(readMarketHeatmapResult(act({ output: null }))).toBeNull();
    expect(readMarketHeatmapResult(act({ output: `${JSON.stringify(RESULT)}${" ".repeat(20_001)}` }))).toBeNull();
    expect(readMarketHeatmapResult(act({ output: "{not json" }))).toBeNull();
    expect(readMarketHeatmapResult(act({ output: JSON.stringify({ ...RESULT, extra: 1 }) }))).toBeNull();
    expect(readMarketHeatmapResult(act({ output: JSON.stringify({ ...RESULT, cells: [{ ...LEADERS[0], weight: 2 }] }) }))).toBeNull();
  });
});

describe("MarketHeatmapResult", () => {
  it("shows the breadth, the first twelve markets by share in ink, the rest counted, and the venue that did not answer", () => {
    const parsed = readMarketHeatmapResult(act());
    if (parsed === null) throw new Error("the fixture must parse");
    render(<MarketHeatmapResult result={parsed} />);
    expect(document.querySelector("[data-vex-area='market-heatmap-breadth']")?.textContent).toBe(
      "5 up, 25 down, 0 flat, volume-weighted -0.34%, $5.0B traded",
    );
    const cells = Array.from(document.querySelectorAll("[data-vex-area='market-heat-cell']"));
    expect(cells).toHaveLength(12);
    expect(cells[0]?.textContent).toContain("BTC");
    expect(cells[0]?.textContent).toContain("63.8% of volume");
    expect(cells[2]?.textContent).toContain("-6.27%");
    // No trading colour on a chat card.
    expect(document.querySelector("[data-trade]")).toBeNull();
    expect(screen.getByText("2 more in the reply's data; the Market overview page draws them all.")).toBeTruthy();
    expect(document.querySelector("[data-vex-area='market-card-venues']")?.textContent).toContain("OKX");
  });
});
