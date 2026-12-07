/**
 * The F01 contract: what the engine's alert service and bus actually produce
 * parses with the shared DTO schemas the IPC channels and the page use. A
 * field added on one side and not the other fails here, not in the app.
 */

import { describe, expect, it } from "vitest";

import {
  acknowledgeFiredResultSchema,
  alertRefusalSchema,
  cancelPriceAlertResultSchema,
  editWatchlistResultSchema,
  priceAlertFiredEventSchema,
  setPriceAlertResultSchema,
  watchlistSnapshotSchema,
} from "@shared/schemas/alerts.js";
import {
  acknowledgeFired,
  addToWatchlist,
  cancelPriceAlert,
  readWatchlist,
  setPriceAlert,
  type AlertServiceDeps,
} from "@vex-agent/alerts/service.js";
import { onPriceAlertFired, emitPriceAlertFired, type PriceAlertFiredEvent } from "@vex-agent/alerts/price-alert-bus.js";
import type { PriceAlertRow, WatchlistItemRow } from "@vex-agent/db/repos/price-alerts.js";
import type { AssetQuote } from "@vex-agent/alerts/prices.js";

const WETH = "0x4200000000000000000000000000000000000006";
const KEY = `base:${WETH}`;
const NOW = new Date("2026-10-24T12:00:00.000Z");

function deps(): AlertServiceDeps {
  const watchlist: WatchlistItemRow[] = [];
  const alerts: PriceAlertRow[] = [];
  return {
    now: () => NOW,
    priceAssets: async () => ({
      quotes: new Map<string, AssetQuote>([
        [KEY, {
          source: "dex",
          assetKey: KEY,
          price: "3500.25",
          priceDecimal: { units: 350025n, scale: 2 },
          quoteAsset: "USD",
          priceKind: "dex",
          change24hPct: -1.25,
          pairAddress: "0xpool",
          dexId: "uniswap",
          symbol: "WETH",
        }],
        ["lighter:rhc:1", {
          source: "lighter",
          assetKey: "lighter:rhc:1",
          price: "90100.5",
          priceDecimal: { units: 901005n, scale: 1 },
          quoteAsset: "USDG",
          priceKind: "mark",
          change24hPct: 0.4,
          symbol: "BTC",
          environment: "rhc",
          marketId: 1,
          kind: "lighter_perp",
        }],
      ]),
      failed: { dex: [], lighter: [] },
    }),
    resolveLighterMarket: async () => ({
      ok: true,
      environment: "rhc",
      marketId: 1,
      symbol: "BTC",
      kind: "lighter_perp",
      quoteAsset: "USDG",
      assetKey: "lighter:rhc:1",
      bundle: null,
    }),
    repo: {
      listWatchlist: async () => [...watchlist],
      addWatchlistItem: async (input) => {
        const item = { id: "w1", createdAt: NOW.toISOString(), ...input };
        watchlist.push(item);
        return { ok: true, item, created: true };
      },
      removeWatchlistItem: async () => true,
      listAlerts: async ({ status }) => alerts.filter((a) => a.status === status),
      createAlert: async (input) => {
        const alert: PriceAlertRow = {
          ...input,
          id: "6f1c2a4e-8b3d-4c5e-9f10-1a2b3c4d5e6f",
          status: "active",
          triggeredAt: null,
          triggeredPrice: null,
          acknowledgedAt: null,
          createdAt: NOW.toISOString(),
        };
        alerts.push(alert);
        return { ok: true, alert, created: true };
      },
      cancelAlert: async (id) => {
        const found = alerts.find((a) => a.id === id);
        return found === undefined ? null : { ...found, status: "cancelled" };
      },
      acknowledgeFired: async (ids) => ids.length,
      clearFired: async (ids) => ids.length,
    },
  };
}

describe("F01 contract: engine output parses with the shared schemas", () => {
  it("setPriceAlert, a refusal, cancel and the snapshot", async () => {
    const d = deps();
    const set = await setPriceAlert(
      { venue: "dex", chain: "base", tokenAddress: WETH, condition: "rises_pct", value: "10", note: "breakout", origin: "app" },
      d,
    );
    expect(setPriceAlertResultSchema.safeParse(set).success).toBe(true);

    const refused = await setPriceAlert(
      { venue: "dex", chain: "base", tokenAddress: WETH, condition: "above", value: "3000", origin: "app" },
      d,
    );
    expect(alertRefusalSchema.safeParse(refused).success).toBe(true);

    if (!set.ok) throw new Error("expected an alert");
    const cancelled = await cancelPriceAlert({ alertId: set.alert.id }, d);
    expect(cancelPriceAlertResultSchema.safeParse(cancelled).success).toBe(true);

    const added = await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: WETH }, d);
    expect(editWatchlistResultSchema.safeParse(added.ok ? { ...added, action: "add" } : added).success).toBe(true);

    const snapshot = await readWatchlist({}, d);
    const parsed = watchlistSnapshotSchema.safeParse(snapshot);
    expect(parsed.success).toBe(true);
    expect(snapshot.items[0]?.quote).toMatchObject({ source: "dex", price: "3500.25", priceUsd: "3500.25", quoteAsset: "USD" });
  });

  it("a Lighter market row carries its kind and quote asset through the snapshot", async () => {
    const d = deps();
    await d.repo.addWatchlistItem(
      { assetKind: "lighter_perp", chain: "rhc", address: "1", assetKey: "lighter:rhc:1", label: "BTC", quoteAsset: "USDG" },
      30,
    );
    const snapshot = await readWatchlist({}, d);
    const parsed = watchlistSnapshotSchema.safeParse(snapshot);
    expect(parsed.success).toBe(true);
    expect(snapshot.items[0]).toMatchObject({ assetKind: "lighter_perp", quoteAsset: "USDG", chain: "rhc" });
    expect(snapshot.items[0]?.quote).toEqual({
      source: "lighter",
      price: "90100.5",
      quoteAsset: "USDG",
      priceKind: "mark",
      change24hPct: 0.4,
      marketId: 1,
    });
    expect(watchlistSnapshotSchema.safeParse({
      ...snapshot,
      items: [{ ...snapshot.items[0], quoteAsset: "US DG" }],
    }).success).toBe(false);
  });

  it("a Lighter alert, its refusals and its view parse", async () => {
    const d = deps();
    const set = await setPriceAlert(
      { venue: "lighter", environment: "rhc", market: "BTC", condition: "above", value: "100000", origin: "chat" },
      d,
    );
    expect(set).toMatchObject({ ok: true, price: "90100.5", quoteAsset: "USDG" });
    expect(setPriceAlertResultSchema.safeParse(set).success).toBe(true);
    const snapshot = await readWatchlist({}, d);
    expect(watchlistSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.activeAlerts[0]).toMatchObject({ assetKind: "lighter_perp", quoteAsset: "USDG", bundleSize: null });
    for (const reason of ["unknown_market", "market_inactive"] as const) {
      expect(alertRefusalSchema.safeParse({ ok: false, reason, message: "No such market." }).success).toBe(true);
    }
  });

  it("acknowledgeFired", async () => {
    const result = await acknowledgeFired({ alertIds: ["6f1c2a4e-8b3d-4c5e-9f10-1a2b3c4d5e6f"], clear: false }, deps());
    expect(acknowledgeFiredResultSchema.safeParse(result).success).toBe(true);
  });

  it("the fired event", () => {
    const seen: PriceAlertFiredEvent[] = [];
    const off = onPriceAlertFired((event) => seen.push(event));
    emitPriceAlertFired({
      alertId: "6f1c2a4e-8b3d-4c5e-9f10-1a2b3c4d5e6f",
      assetKey: KEY,
      assetKind: "token",
      chain: "base",
      label: "WETH",
      quoteAsset: null,
      bundleSize: null,
      condition: "rises_pct",
      value: "10",
      direction: "above",
      triggerPrice: "3850.275",
      triggeredPrice: "3851",
      triggeredAt: NOW.toISOString(),
      note: null,
    });
    off();
    expect(seen).toHaveLength(1);
    expect(priceAlertFiredEventSchema.safeParse(seen[0]).success).toBe(true);
  });
});
