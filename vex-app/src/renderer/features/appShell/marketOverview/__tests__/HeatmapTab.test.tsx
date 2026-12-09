/**
 * The heatmap's tiles for keyboards and screen readers: each tile is reached
 * by Tab, carries its figures as one sentence, and shows the same words in
 * the kit tooltip on focus and on hover. No `title` attribute.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MarketHeatmapOutput } from "@shared/schemas/market-overview.js";
import { HeatmapTab, heatTileSentence } from "../HeatmapTab.js";

const NOW = Date.UTC(2026, 11, 7, 14, 24);

function cell(base: string, change: number, volume: number, weight: number) {
  return {
    base,
    venue: "hyperliquid" as const,
    symbol: base,
    kind: "perp" as const,
    quote: "USD",
    assetClass: "crypto" as const,
    price: 60.5,
    changePct24h: change,
    quoteVolume24h: volume,
    otherVenues: [],
    maxPriceGapPct: null,
    observedAt: NOW,
    weight,
  };
}

const HEATMAP: MarketHeatmapOutput = {
  scope: "merged",
  includeStocks: false,
  minVolume24h: 1_000_000,
  cells: [cell("BTC", 0.6, 800_000_000, 0.8), cell("HYPE", -6.27, 200_000_000, 0.2)],
  breadth: { up: 1, down: 1, flat: 0, volumeWeightedChangePct: -0.774, totalQuoteVolume24h: 1_000_000_000 },
  venues: [{ venue: "hyperliquid", status: "ok", observedAt: NOW }],
  observedAt: NOW,
  window: "24 hour figures as each venue defines them.",
};

const [BTC_CELL, HYPE_CELL] = HEATMAP.cells;
if (BTC_CELL === undefined || HYPE_CELL === undefined) throw new Error("the heatmap fixture has two cells");

afterEach(() => {
  cleanup();
});

describe("HeatmapTab tiles", () => {
  it("are focusable and carry their figures as one sentence, with no title attribute", () => {
    render(<HeatmapTab heatmap={HEATMAP} />);
    const tiles = screen.getAllByTestId("overview-heat-tile");
    expect(tiles).toHaveLength(2);
    for (const tile of tiles) {
      expect(tile.getAttribute("tabindex")).toBe("0");
      expect(tile.hasAttribute("title")).toBe(false);
    }
    const words = tiles[1]?.querySelector("[data-testid='overview-heat-tile-words']");
    expect(words?.className).toBe("sr-only");
    expect(words?.textContent).toBe(heatTileSentence(HYPE_CELL));
    expect(words?.textContent).toContain("HYPE: ");
    expect(words?.textContent).toContain("-6.27%");
    expect(words?.textContent).toContain("20.0% of the volume shown");
    // The drawn figures are decoration for the sentence.
    for (const drawn of tiles[1]?.querySelectorAll("span:not(.sr-only)") ?? []) {
      expect(drawn.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("shows the same words in the kit tooltip on focus and on hover", () => {
    render(<HeatmapTab heatmap={HEATMAP} />);
    const [btc, hype] = screen.getAllByTestId("overview-heat-tile");
    if (btc === undefined || hype === undefined) throw new Error("no tiles");
    fireEvent.focus(btc);
    expect(screen.getByRole("tooltip").textContent).toBe(heatTileSentence(BTC_CELL));
    fireEvent.blur(btc);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(hype);
    expect(screen.getByRole("tooltip").textContent).toBe(heatTileSentence(HYPE_CELL));
    fireEvent.mouseLeave(hype);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
