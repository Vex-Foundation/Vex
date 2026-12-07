import { describe, expect, it } from "vitest";
import {
  venueRows,
  venueUnavailable,
  type MarketVenue,
} from "../../../../../lib/market-overview/ticker.js";
import { topMoversResultSchema } from "../../../../../lib/market-overview/result-schema.js";
import type { VenuesSnapshot } from "../../../../../tools/cex-public/venues.js";
import { marketTopMoversHandler } from "../../../../../vex-agent/tools/protocols/market/handlers/top-movers.js";
import { row } from "../../../market-overview/_rows.js";

const NOW = 1_765_000_000_000;

const ROWS = [
  row({ venue: "binance-spot", symbol: "SOLUSDT", base: "SOL", last: 60, changePct24h: 4, quoteVolume24h: 400_000_000 }),
  row({ venue: "hyperliquid", kind: "perp", symbol: "SOL", base: "SOL", quote: "USD", last: 60.1, changePct24h: 3.8, quoteVolume24h: 90_000_000 }),
  row({ venue: "binance-spot", symbol: "DOGEUSDT", base: "DOGE", last: 0.05, changePct24h: -6, quoteVolume24h: 80_000_000 }),
  row({ venue: "hyperliquid", kind: "perp", symbol: "xyz:TSLA", base: "TSLA", quote: "USD", last: 372, changePct24h: -9.3, quoteVolume24h: 88_000_000, assetClass: "rwa" }),
];

function reader(down: MarketVenue[] = []) {
  const asked: Array<readonly MarketVenue[] | undefined> = [];
  const read = async (venues?: readonly MarketVenue[]): Promise<VenuesSnapshot> => {
    asked.push(venues);
    const list = venues ?? (["binance-spot", "bybit", "hyperliquid"] as const);
    return {
      answers: list.map((v) =>
        down.includes(v)
          ? venueUnavailable(v, "geo_blocked", "HTTP 451", NOW)
          : venueRows(v, ROWS.filter((r) => r.venue === v), NOW),
      ),
      observedAt: NOW,
    };
  };
  return { read, asked };
}

async function run(params: Record<string, unknown>, down: MarketVenue[] = []) {
  const r = reader(down);
  const result = await marketTopMoversHandler(params, r.read);
  return { result, asked: r.asked };
}

describe("market.topMovers", () => {
  it("merges venues by asset by default, with the deepest market's figures and the other venues", async () => {
    const { result } = await run({});
    expect(result.success).toBe(true);
    const data = topMoversResultSchema.passthrough().parse(result.data);

    expect(data.scope).toBe("merged");
    expect(data.gainers).toEqual([
      expect.objectContaining({ base: "SOL", venue: "binance-spot", changePct24h: 4, quoteVolume24h: 490_000_000, otherVenues: ["hyperliquid"] }),
    ]);
    expect(data.losers.map((r) => r.base)).toEqual(["DOGE"]);
  });

  it("ranks one venue alone when asked, reading only that venue", async () => {
    const { result, asked } = await run({ venue: "hyperliquid" });
    const data = topMoversResultSchema.passthrough().parse(result.data);

    expect(asked).toEqual([["hyperliquid"]]);
    expect(data.gainers.map((r) => r.symbol)).toEqual(["SOL"]);
    expect(data.gainers[0]?.otherVenues).toEqual([]);
    expect(data.venues.map((v) => v.venue)).toEqual(["hyperliquid"]);
  });

  it("lets stock contracts in only when asked", async () => {
    const without = topMoversResultSchema.passthrough().parse((await run({})).result.data);
    const withStocks = topMoversResultSchema.passthrough().parse((await run({ includeStocks: true })).result.data);
    expect(without.losers.some((r) => r.base === "TSLA")).toBe(false);
    expect(withStocks.losers[0]).toMatchObject({ base: "TSLA", assetClass: "rwa" });
  });

  it("names a venue that did not answer and says what the list does not cover", async () => {
    const { result } = await run({}, ["binance-spot"]);
    const data = result.data as Record<string, unknown>;
    const parsed = topMoversResultSchema.passthrough().parse(data);

    expect(parsed.venues).toContainEqual({
      venue: "binance-spot",
      status: "unavailable",
      reason: "geo_blocked",
      detail: "HTTP 451",
      observedAt: NOW,
    });
    expect(String(data.unavailableNote)).toContain("binance-spot (geo_blocked)");
    expect(parsed.gainers[0]).toMatchObject({ base: "SOL", venue: "hyperliquid" });
  });

  it.each([
    [{ venue: "coinbase" }, '"venue" must be one of'],
    [{ limit: 0 }, '"limit" must be a whole number between 1 and 25'],
    [{ limit: 26 }, '"limit" must be a whole number between 1 and 25'],
    [{ limit: 2.5 }, '"limit" must be a whole number'],
    [{ minVolume24h: -1 }, '"minVolume24h" must be a number of 0 or more'],
  ])("refuses %o", async (params, message) => {
    const { result, asked } = await run(params);
    expect(result.success).toBe(false);
    expect(result.output).toContain(message);
    expect(asked).toEqual([]);
  });
});
