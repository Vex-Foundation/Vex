/**
 * The payloads below are SYNTHETIC, shaped after Bybit's published v5 API
 * reference (`GET /v5/market/tickers`, `GET /v5/market/instruments-info`).
 * They are not captures: on 2026-12-07 the build machine could not resolve
 * `api.bybit.com` (see `src/tools/cex-public/CexPublic.md`), so no dated
 * fixture exists yet. The live test `cex-public-live.test.ts` is where the
 * real endpoint is proven.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { bybitInstrumentsUrl, bybitTickersUrl, readBybit } from "../../tools/cex-public/bybit.js";
import { CexPublicReader } from "../../tools/cex-public/read.js";
import { json, stubRoutes } from "./_routes.js";

const NOW = 1_765_000_000_000;

function ok(result: unknown): Response {
  return json({ retCode: 0, retMsg: "OK", result, time: NOW });
}

const SPOT_INSTRUMENTS = ok({
  category: "spot",
  list: [
    { symbol: "BTCUSDT", baseCoin: "BTC", quoteCoin: "USDT", status: "Trading" },
    { symbol: "GONEUSDT", baseCoin: "GONE", quoteCoin: "USDT", status: "Closed" },
  ],
});

const LINEAR_PAGE_1 = ok({
  category: "linear",
  list: [
    { symbol: "BTCUSDT", baseCoin: "BTC", quoteCoin: "USDT", status: "Trading", contractType: "LinearPerpetual" },
    { symbol: "BTC-26DEC26", baseCoin: "BTC", quoteCoin: "USDC", status: "Trading", contractType: "LinearFutures" },
  ],
  nextPageCursor: "page2",
});

const LINEAR_PAGE_2 = ok({
  category: "linear",
  list: [
    { symbol: "1000PEPEUSDT", baseCoin: "1000PEPE", quoteCoin: "USDT", status: "Trading", contractType: "LinearPerpetual" },
    { symbol: "OLDUSDT", baseCoin: "OLD", quoteCoin: "USDT", status: "Settling", contractType: "LinearPerpetual" },
  ],
  nextPageCursor: "",
});

const SPOT_TICKERS = ok({
  category: "spot",
  list: [
    { symbol: "BTCUSDT", lastPrice: "46710", price24hPcnt: "0.0159", turnover24h: "800000000.5" },
    { symbol: "GONEUSDT", lastPrice: "1", price24hPcnt: "0.5", turnover24h: "10" },
  ],
});

const LINEAR_TICKERS = ok({
  category: "linear",
  list: [
    { symbol: "BTCUSDT", lastPrice: "46705", price24hPcnt: "0.016", turnover24h: "5000000000" },
    { symbol: "BTC-26DEC26", lastPrice: "47000", price24hPcnt: "0.01", turnover24h: "1000" },
    { symbol: "1000PEPEUSDT", lastPrice: "0.003632", price24hPcnt: "-0.0425", turnover24h: "90000000" },
    { symbol: "OLDUSDT", lastPrice: "0.5", price24hPcnt: "-0.9", turnover24h: "100" },
  ],
});

function allRoutes(): Record<string, Response> {
  return {
    [bybitInstrumentsUrl("spot")]: SPOT_INSTRUMENTS,
    [bybitInstrumentsUrl("linear")]: LINEAR_PAGE_1,
    [bybitInstrumentsUrl("linear", "page2")]: LINEAR_PAGE_2,
    [bybitTickersUrl("spot")]: SPOT_TICKERS,
    [bybitTickersUrl("linear")]: LINEAR_TICKERS,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readBybit", () => {
  it("reads spot and perpetual markets, pages the linear catalogue, and turns the fraction into a percent", async () => {
    const routed = stubRoutes(allRoutes());
    const answer = await readBybit(new CexPublicReader({ now: () => NOW }));

    expect(answer.status).toBe("ok");
    if (answer.status !== "ok") return;
    expect(
      answer.rows.map((r) => [r.kind, r.symbol, r.base, r.quote, r.unitMultiplier, r.changePct24h, r.quoteVolume24h]),
    ).toEqual([
      ["spot", "BTCUSDT", "BTC", "USDT", 1, 1.59, 800000000.5],
      ["perp", "BTCUSDT", "BTC", "USDT", 1, 1.6, 5000000000],
      ["perp", "1000PEPEUSDT", "PEPE", "USDT", 1000, -4.25, 90000000],
    ]);
    expect(answer.rows.every((r) => r.venue === "bybit" && r.window === "rolling_24h")).toBe(true);
    expect(routed.calls).toEqual([
      bybitInstrumentsUrl("spot"),
      bybitTickersUrl("spot"),
      bybitInstrumentsUrl("linear"),
      bybitInstrumentsUrl("linear", "page2"),
      bybitTickersUrl("linear"),
    ]);
  });

  it("answers unavailable for all of Bybit when the linear read fails", async () => {
    stubRoutes({ ...allRoutes(), [bybitTickersUrl("linear")]: json({}, 403) });

    expect(await readBybit(new CexPublicReader({ now: () => NOW }))).toEqual({
      venue: "bybit",
      status: "unavailable",
      reason: "geo_blocked",
      detail: "HTTP 403",
      observedAt: NOW,
    });
  });

  it("answers a non-zero retCode as invalid", async () => {
    stubRoutes({
      ...allRoutes(),
      [bybitInstrumentsUrl("spot")]: json({ retCode: 10006, retMsg: "Too many visits!", result: {} }),
    });

    expect(await readBybit(new CexPublicReader({ now: () => NOW }))).toMatchObject({
      venue: "bybit",
      status: "unavailable",
      reason: "invalid",
    });
  });

  it("stops paging when the cursor repeats", async () => {
    const routed = stubRoutes({
      ...allRoutes(),
      [bybitInstrumentsUrl("linear", "page2")]: ok({ list: [], nextPageCursor: "page2" }),
    });

    await readBybit(new CexPublicReader({ now: () => NOW }));
    expect(routed.calls.filter((c) => c.includes("cursor=page2"))).toHaveLength(1);
  });
});
