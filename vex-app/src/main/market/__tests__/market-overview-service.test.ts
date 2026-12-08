/**
 * The Market overview reads, over injected handlers.
 *
 * What is faked: the three `market.*` handlers, which the root suite pins
 * against fixtures and live (`src/__tests__/vex-agent/tools/protocols/market/`).
 * What is real: the joining of reads per view, abort, and the shared output
 * schemas the channels validate against.
 */

import { describe, expect, it } from "vitest";

import type { ToolResult } from "@vex-agent/tools/types.js";
import { MarketOverviewService, type MarketOverviewDeps } from "../market-overview-service.js";

const NOW = 1_765_000_000_000;

function moversData(scope: string) {
  return {
    scope,
    includeStocks: false,
    minVolume24h: 1_000_000,
    gainers: [
      {
        base: "SOL", venue: "hyperliquid", symbol: "SOL", kind: "perp", quote: "USD", assetClass: "crypto",
        price: 60, changePct24h: 4, quoteVolume24h: 90_000_000, otherVenues: [], maxPriceGapPct: null, observedAt: NOW,
      },
    ],
    losers: [],
    venues: [
      { venue: "hyperliquid", status: "ok", observedAt: NOW },
      { venue: "bybit", status: "unavailable", reason: "geo_blocked", detail: "HTTP 403", observedAt: NOW },
    ],
    observedAt: NOW,
    window: "24 hour figures as each venue defines them.",
    unavailableNote: "Not included because the venue did not answer from this machine: bybit (geo_blocked).",
  };
}

const HEATMAP = {
  scope: "merged",
  includeStocks: false,
  minVolume24h: 1_000_000,
  cells: [
    {
      base: "BTC", venue: "hyperliquid", symbol: "BTC", kind: "perp", quote: "USD", assetClass: "crypto", price: 46_000,
      changePct24h: 1, quoteVolume24h: 1_000_000_000, otherVenues: ["lighter"], maxPriceGapPct: 0.05, observedAt: NOW, weight: 1,
    },
  ],
  breadth: { up: 1, down: 0, flat: 0, volumeWeightedChangePct: 1, totalQuoteVolume24h: 1_000_000_000 },
  venues: [{ venue: "hyperliquid", status: "ok", observedAt: NOW }],
  observedAt: NOW,
  window: "24 hour figures as each venue defines them.",
};

const LOOKUP = {
  query: "PEPE",
  queryKind: "text",
  symbol: "PEPE",
  exchangeMatch: "symbol",
  markets: [],
  omittedMarkets: 0,
  primary: null,
  sameSymbolTokens: [],
  venues: [{ venue: "bybit", status: "unavailable", reason: "network" }],
  pools: { status: "ok", providerCapped: false, belowLiquidityFloor: 0 },
  notes: ["Not checked because the exchange did not answer from this machine: bybit (network)."],
};

function okResult(data: Record<string, unknown>): ToolResult {
  return { success: true, output: JSON.stringify(data), data };
}

interface Gate {
  calls: Array<Record<string, unknown>>;
  signals: AbortSignal[];
  release: () => void;
}

function gatedDeps(): { deps: MarketOverviewDeps; movers: Gate; lookup: Gate } {
  const make = (): Gate & { wait: () => Promise<void> } => {
    let open: () => void = () => undefined;
    let ready = new Promise<void>((resolve) => { open = resolve; });
    const gate = {
      calls: [] as Array<Record<string, unknown>>,
      signals: [] as AbortSignal[],
      release: () => {
        open();
        ready = Promise.resolve();
      },
      wait: () => ready,
    };
    return gate;
  };
  const movers = make();
  const lookup = make();
  const deps: MarketOverviewDeps = {
    movers: async (params) => {
      movers.calls.push(params);
      await movers.wait();
      return okResult(moversData(String(params.venue)));
    },
    heatmap: async () => okResult(HEATMAP),
    lookup: async (params, signal) => {
      lookup.calls.push(params);
      lookup.signals.push(signal);
      await lookup.wait();
      return okResult(LOOKUP);
    },
  };
  return { deps, movers, lookup };
}

describe("MarketOverviewService", () => {
  it("returns the movers the tool returned, with its venue notices", async () => {
    const { deps, movers } = gatedDeps();
    movers.release();
    const result = await new MarketOverviewService(deps).readMovers({ venue: "merged", includeStocks: false });
    expect(result.gainers[0]?.base).toBe("SOL");
    expect(result.venues).toContainEqual(expect.objectContaining({ venue: "bybit", status: "unavailable", reason: "geo_blocked" }));
    expect(result.unavailableNote).toContain("bybit");
    expect(movers.calls).toEqual([{ venue: "merged", includeStocks: false }]);
  });

  it("joins a second request for the same view to the read in flight", async () => {
    const { deps, movers } = gatedDeps();
    const service = new MarketOverviewService(deps);
    const first = service.readMovers({ venue: "merged", includeStocks: false });
    const second = service.readMovers({ venue: "merged", includeStocks: false });
    expect(service.readsInFlight).toBe(1);
    movers.release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(movers.calls).toHaveLength(1);
    expect(service.readsInFlight).toBe(0);
  });

  it("reads two different views separately", async () => {
    const { deps, movers } = gatedDeps();
    const service = new MarketOverviewService(deps);
    const merged = service.readMovers({ venue: "merged", includeStocks: false });
    const one = service.readMovers({ venue: "lighter", includeStocks: false, limit: 5 });
    expect(service.readsInFlight).toBe(2);
    movers.release();
    await Promise.all([merged, one]);
    expect(movers.calls).toEqual([
      { venue: "merged", includeStocks: false },
      { venue: "lighter", includeStocks: false, limit: 5 },
    ]);
  });

  it("starts a fresh read once the last one settled", async () => {
    const { deps, movers } = gatedDeps();
    movers.release();
    const service = new MarketOverviewService(deps);
    await service.readMovers({ venue: "merged", includeStocks: false });
    await service.readMovers({ venue: "merged", includeStocks: false });
    expect(movers.calls).toHaveLength(2);
  });

  it("lets one caller abort without cancelling the read another still waits on", async () => {
    const { deps, lookup } = gatedDeps();
    const service = new MarketOverviewService(deps);
    const leaving = new AbortController();
    const staying = new AbortController();
    const first = service.lookup({ query: "PEPE" }, leaving.signal);
    const second = service.lookup({ query: " PEPE " }, staying.signal);
    leaving.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(lookup.signals[0]?.aborted).toBe(false);
    lookup.release();
    await expect(second).resolves.toMatchObject({ symbol: "PEPE" });
    expect(lookup.calls).toEqual([{ query: "PEPE" }]);
  });

  it("aborts the shared read when every caller has left", async () => {
    const { deps, lookup } = gatedDeps();
    const service = new MarketOverviewService(deps);
    const a = new AbortController();
    const b = new AbortController();
    const first = service.lookup({ query: "PEPE" }, a.signal);
    const second = service.lookup({ query: "PEPE" }, b.signal);
    a.abort();
    b.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    expect(lookup.signals[0]?.aborted).toBe(true);
    expect(service.readsInFlight).toBe(0);
  });

  it("refuses a request whose signal already aborted, without reading", async () => {
    const { deps, movers } = gatedDeps();
    const controller = new AbortController();
    controller.abort();
    await expect(
      new MarketOverviewService(deps).readMovers({ venue: "merged", includeStocks: false }, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(movers.calls).toEqual([]);
  });

  it("returns the heatmap and the lookup through their output schemas", async () => {
    const { deps, lookup } = gatedDeps();
    lookup.release();
    const service = new MarketOverviewService(deps);
    await expect(service.readHeatmap({ venue: "merged", includeStocks: false })).resolves.toMatchObject({ breadth: { up: 1 } });
    await expect(service.lookup({ query: "PEPE" })).resolves.toMatchObject({ notes: [expect.stringContaining("bybit")] });
  });

  it("fails a tool answer that does not match the shared contract", async () => {
    const service = new MarketOverviewService({
      movers: async () => okResult({ ...moversData("merged"), gainers: [{ base: "SOL" }] }),
      heatmap: async () => okResult(HEATMAP),
      lookup: async () => okResult(LOOKUP),
    });
    await expect(service.readMovers({ venue: "merged", includeStocks: false })).rejects.toThrow();
    expect(service.readsInFlight).toBe(0);
  });
});
