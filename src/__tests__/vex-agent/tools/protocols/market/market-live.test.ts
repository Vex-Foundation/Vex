/**
 * The three `market` tools against the live public endpoints, and a venue
 * blocked on purpose.
 *
 * Gated: runs only with `VEX_MARKET_LIVE=1` (`pnpm test:market:live`). It
 * calls the real handlers the agent calls, through the real keyless reader
 * and the real DexScreener search, and checks each answer against the result
 * schema the chat cards parse. A machine where a venue is refused names it in
 * `VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE`, as for the venue live test.
 *
 * The blocked-venue case stands in for a hosts-file block of api.bybit.com:
 * every request to that host fails the way an unresolvable name does, and
 * the tool must name Bybit as unavailable rather than leave it out or fail.
 *
 * This is NOT the real-chat check. That one needs a model key and a running
 * app, and is recorded in `src/tools/cex-public/CexPublic.md`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { MARKET_VENUES, type MarketVenue } from "../../../../../lib/market-overview/ticker.js";
import {
  heatmapResultSchema,
  lookupResultSchema,
  topMoversResultSchema,
} from "../../../../../lib/market-overview/result-schema.js";
import { CexPublicReader } from "../../../../../tools/cex-public/read.js";
import { readVenues } from "../../../../../tools/cex-public/venues.js";
import { marketHeatmapHandler } from "../../../../../vex-agent/tools/protocols/market/handlers/heatmap.js";
import { defaultLookupDeps, marketLookupHandler } from "../../../../../vex-agent/tools/protocols/market/handlers/lookup.js";
import { marketTopMoversHandler } from "../../../../../vex-agent/tools/protocols/market/handlers/top-movers.js";

const RUN_LIVE = process.env.VEX_MARKET_LIVE === "1";
/** A refused host can take the reader's whole 15 second timeout per read. */
const LIVE_TIMEOUT_MS = 90_000;
const describeLive = RUN_LIVE ? describe : describe.skip;

const EXPECT_UNAVAILABLE = new Set(
  (process.env.VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0),
);

function expectEveryVenueAccountedFor(venues: readonly { venue: MarketVenue; status: string; reason?: string }[]) {
  expect(venues.map((v) => v.venue)).toEqual([...MARKET_VENUES]);
  for (const v of venues) {
    console.log(`[market-live]   ${v.venue}: ${v.status}${v.reason === undefined ? "" : ` (${v.reason})`}`);
    if (EXPECT_UNAVAILABLE.has(v.venue)) expect(v.status, `${v.venue} expected unavailable here`).toBe("unavailable");
    else expect(v.status, `${v.venue} did not answer`).toBe("ok");
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describeLive("market tools, live", () => {
  it("top movers returns live gainers and losers", async () => {
    const result = await marketTopMoversHandler({ limit: 5 });
    expect(result.success, result.output).toBe(true);
    const data = topMoversResultSchema.passthrough().parse(result.data);
    console.log(`[market-live] topMovers at ${new Date(data.observedAt).toISOString()}`);
    for (const r of data.gainers) console.log(`[market-live]   + ${r.base} ${r.changePct24h.toFixed(2)}% on ${r.venue} ${r.symbol}, vol ${Math.round(r.quoteVolume24h)}`);
    for (const r of data.losers) console.log(`[market-live]   - ${r.base} ${r.changePct24h.toFixed(2)}% on ${r.venue} ${r.symbol}, vol ${Math.round(r.quoteVolume24h)}`);
    expectEveryVenueAccountedFor(data.venues);
    expect(data.gainers.length).toBeGreaterThan(0);
    expect(data.losers.length).toBeGreaterThan(0);
    expect(Date.now() - data.observedAt).toBeLessThan(120_000);
  }, LIVE_TIMEOUT_MS);

  it("the heatmap returns live cells and breadth", async () => {
    const result = await marketHeatmapHandler({});
    expect(result.success, result.output).toBe(true);
    const data = heatmapResultSchema.passthrough().parse(result.data);
    console.log(`[market-live] heatmap: ${data.cells.length} cells, up ${data.breadth.up}, down ${data.breadth.down}, flat ${data.breadth.flat}, weighted ${data.breadth.volumeWeightedChangePct?.toFixed(3)}%`);
    console.log(`[market-live]   top cells: ${data.cells.slice(0, 5).map((c) => `${c.base} ${(c.weight * 100).toFixed(1)}%`).join(", ")}`);
    expectEveryVenueAccountedFor(data.venues);
    expect(data.cells.length).toBe(30);
    expect(data.breadth.up + data.breadth.down + data.breadth.flat).toBe(30);
    expect(data.cells.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(1, 6);
  }, LIVE_TIMEOUT_MS);

  it("where does PEPE trade answers live exchange markets and pools", async () => {
    const result = await marketLookupHandler({ query: "PEPE" }, defaultLookupDeps());
    expect(result.success, result.output).toBe(true);
    const data = lookupResultSchema.passthrough().parse(result.data);
    console.log(`[market-live] lookup PEPE: symbol ${data.symbol}, primary ${JSON.stringify(data.primary?.market)} because ${data.primary?.reason}`);
    for (const m of data.markets) {
      console.log(`[market-live]   ${m.type === "exchange" ? `${m.venue} ${m.symbol} vol ${Math.round(m.volume24hUsd)}` : `pool ${m.chainId}/${m.dexId} ${m.pairAddress} liq ${Math.round(m.liquidityUsd)}`}`);
    }
    console.log(`[market-live]   same-symbol tokens: ${data.sameSymbolTokens.length}; pools ${JSON.stringify(data.pools)}`);
    expectEveryVenueAccountedFor(data.venues);
    expect(data.symbol).toBe("PEPE");
    expect(data.markets.some((m) => m.type === "exchange")).toBe(true);
    expect(data.pools.status).toBe("ok");
    expect(data.markets.some((m) => m.type === "pool")).toBe(true);
    expect(data.primary).not.toBeNull();
  }, LIVE_TIMEOUT_MS);

  it("a venue blocked on purpose is reported as unavailable, and the others still answer", async () => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "api.bybit.com") {
        return Promise.reject(new TypeError("fetch failed: getaddrinfo ENOTFOUND api.bybit.com"));
      }
      return realFetch(input, init);
    });
    // A fresh reader, so nothing cached by the cases above can answer for Bybit.
    const reader = new CexPublicReader();
    const result = await marketTopMoversHandler({ limit: 5 }, (venues) =>
      readVenues(venues === undefined ? { reader } : { reader, venues }),
    );
    expect(result.success, result.output).toBe(true);
    const data = topMoversResultSchema.passthrough().parse(result.data);
    const bybit = data.venues.find((v) => v.venue === "bybit");
    console.log(`[market-live] blocked bybit: ${JSON.stringify(bybit)}`);
    console.log(`[market-live] unavailableNote: ${String((result.data as Record<string, unknown>).unavailableNote)}`);
    expect(bybit).toMatchObject({ status: "unavailable", reason: "network" });
    expect(String((result.data as Record<string, unknown>).unavailableNote)).toContain("bybit (network)");
    expect(data.venues.some((v) => v.status === "ok")).toBe(true);
    expect(data.gainers.length).toBeGreaterThan(0);
  }, LIVE_TIMEOUT_MS);
});
