import { describe, expect, it } from "vitest";
import {
  venueRows,
  venueUnavailable,
  type MarketVenue,
} from "../../../../../lib/market-overview/ticker.js";
import { heatmapResultSchema } from "../../../../../lib/market-overview/result-schema.js";
import type { VenuesSnapshot } from "../../../../../tools/cex-public/venues.js";
import { marketHeatmapHandler } from "../../../../../vex-agent/tools/protocols/market/handlers/heatmap.js";
import { row } from "../../../market-overview/_rows.js";

const NOW = 1_765_000_000_000;

const ROWS = [
  row({ venue: "binance-spot", symbol: "BTCUSDT", base: "BTC", last: 46_000, changePct24h: 1, quoteVolume24h: 600_000_000 }),
  row({ venue: "hyperliquid", kind: "perp", symbol: "BTC", base: "BTC", quote: "USD", last: 46_010, changePct24h: 1.1, quoteVolume24h: 200_000_000 }),
  row({ venue: "binance-spot", symbol: "ETHUSDT", base: "ETH", last: 1_450, changePct24h: -2, quoteVolume24h: 200_000_000 }),
  row({ venue: "binance-spot", symbol: "THINUSDT", base: "THIN", last: 1, changePct24h: 40, quoteVolume24h: 10_000 }),
  row({ venue: "hyperliquid", kind: "perp", symbol: "xyz:TSLA", base: "TSLA", quote: "USD", last: 372, changePct24h: -9, quoteVolume24h: 88_000_000, assetClass: "rwa" }),
];

function reader(down: MarketVenue[] = []) {
  const asked: Array<readonly MarketVenue[] | undefined> = [];
  const read = async (venues?: readonly MarketVenue[]): Promise<VenuesSnapshot> => {
    asked.push(venues);
    const list = venues ?? (["binance-spot", "hyperliquid"] as const);
    return {
      answers: list.map((v) =>
        down.includes(v)
          ? venueUnavailable(v, "rate_limited", "HTTP 429", NOW, 30)
          : venueRows(v, ROWS.filter((r) => r.venue === v), NOW),
      ),
      observedAt: NOW,
    };
  };
  return { read, asked };
}

async function run(params: Record<string, unknown>, down: MarketVenue[] = []) {
  const r = reader(down);
  const result = await marketHeatmapHandler(params, r.read);
  return { result, asked: r.asked };
}

describe("market.heatmap", () => {
  it("makes one cell per asset by default, sized by its volume across venues", async () => {
    const data = heatmapResultSchema.passthrough().parse((await run({})).result.data);

    expect(data.cells.map((c) => c.base)).toEqual(["BTC", "ETH"]);
    expect(data.cells[0]).toMatchObject({ venue: "binance-spot", quoteVolume24h: 800_000_000, weight: 0.8, otherVenues: ["hyperliquid"] });
    expect(data.cells[1]?.weight).toBeCloseTo(0.2, 12);
    expect(data.breadth).toEqual({ up: 1, down: 1, flat: 0, volumeWeightedChangePct: 0.4, totalQuoteVolume24h: 1_000_000_000 });
  });

  it("maps one venue alone when asked", async () => {
    const { result, asked } = await run({ venue: "hyperliquid", includeStocks: true });
    const data = heatmapResultSchema.passthrough().parse(result.data);

    expect(asked).toEqual([["hyperliquid"]]);
    expect(data.cells.map((c) => c.symbol)).toEqual(["BTC", "xyz:TSLA"]);
    expect(data.breadth.up).toBe(1);
    expect(data.breadth.down).toBe(1);
  });

  it("caps the cells at the limit, the most traded first", async () => {
    const data = heatmapResultSchema.passthrough().parse((await run({ limit: 1 })).result.data);
    expect(data.cells.map((c) => c.base)).toEqual(["BTC"]);
    expect(data.cells[0]?.weight).toBe(1);
  });

  it("names a venue that did not answer", async () => {
    const { result } = await run({}, ["hyperliquid"]);
    const data = result.data as Record<string, unknown>;
    const parsed = heatmapResultSchema.passthrough().parse(data);

    expect(parsed.venues).toContainEqual({
      venue: "hyperliquid",
      status: "unavailable",
      reason: "rate_limited",
      detail: "HTTP 429",
      retryAfterSeconds: 30,
      observedAt: NOW,
    });
    expect(String(data.unavailableNote)).toContain("hyperliquid (rate_limited)");
    expect(parsed.cells[0]).toMatchObject({ base: "BTC", quoteVolume24h: 600_000_000, otherVenues: [] });
  });

  it("answers an empty map with null weighted change rather than a made-up figure", async () => {
    const data = heatmapResultSchema.passthrough().parse((await run({ minVolume24h: 1e12 })).result.data);
    expect(data.cells).toEqual([]);
    expect(data.breadth.volumeWeightedChangePct).toBeNull();
  });

  it.each([
    [{ venue: "kraken" }, '"venue" must be one of'],
    [{ limit: 0 }, '"limit" must be a whole number between 1 and 100'],
    [{ limit: 101 }, '"limit" must be a whole number between 1 and 100'],
    [{ minVolume24h: -5 }, '"minVolume24h" must be a number of 0 or more'],
  ])("refuses %o", async (params, message) => {
    const { result, asked } = await run(params);
    expect(result.success).toBe(false);
    expect(result.output).toContain(message);
    expect(asked).toEqual([]);
  });
});
