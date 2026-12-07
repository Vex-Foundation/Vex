/**
 * The payloads below are SYNTHETIC, shaped after Binance's published USDⓈ-M
 * futures API reference (`GET /fapi/v1/ticker/24hr`, `GET /fapi/v1/exchangeInfo`).
 * They are not captures: on 2026-12-07 the build machine could not resolve
 * `fapi.binance.com` (see `src/tools/cex-public/CexPublic.md`), so no dated
 * fixture exists yet. The live test `cex-public-live.test.ts` is where the
 * real endpoint is proven.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BINANCE_USDM_EXCHANGE_INFO_URL,
  BINANCE_USDM_TICKERS_URL,
  readBinanceUsdm,
} from "../../tools/cex-public/binance-usdm.js";
import { CexPublicReader } from "../../tools/cex-public/read.js";
import { json, stubRoutes } from "./_routes.js";

const NOW = 1_765_000_000_000;

const EXCHANGE_INFO = {
  symbols: [
    { symbol: "BTCUSDT", status: "TRADING", contractType: "PERPETUAL", baseAsset: "BTC", quoteAsset: "USDT", underlyingType: "COIN" },
    { symbol: "1000PEPEUSDT", status: "TRADING", contractType: "PERPETUAL", baseAsset: "1000PEPE", quoteAsset: "USDT", underlyingType: "COIN" },
    { symbol: "BTCUSDT_261225", status: "TRADING", contractType: "CURRENT_QUARTER", baseAsset: "BTC", quoteAsset: "USDT", underlyingType: "COIN" },
    { symbol: "OLDUSDT", status: "SETTLING", contractType: "PERPETUAL", baseAsset: "OLD", quoteAsset: "USDT", underlyingType: "COIN" },
    { symbol: "XAUUSDT", status: "TRADING", contractType: "PERPETUAL", baseAsset: "XAU", quoteAsset: "USDT", underlyingType: "COMMODITY" },
  ],
};

const TICKERS = [
  { symbol: "BTCUSDT", lastPrice: "46700.0", priceChangePercent: "1.6", quoteVolume: "9000000000" },
  { symbol: "1000PEPEUSDT", lastPrice: "0.003633", priceChangePercent: "3.65", quoteVolume: "250000000" },
  { symbol: "BTCUSDT_261225", lastPrice: "47100.0", priceChangePercent: "1.5", quoteVolume: "1000000" },
  { symbol: "OLDUSDT", lastPrice: "1.0", priceChangePercent: "80", quoteVolume: "5000000" },
  { symbol: "XAUUSDT", lastPrice: "4100.5", priceChangePercent: "-0.4", quoteVolume: "30000000" },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readBinanceUsdm", () => {
  it("keeps trading perpetuals, reads 1000PEPE as PEPE times 1000, and leaves non-coin contracts unclassified", async () => {
    stubRoutes({
      [BINANCE_USDM_EXCHANGE_INFO_URL]: json(EXCHANGE_INFO),
      [BINANCE_USDM_TICKERS_URL]: json(TICKERS),
    });
    const answer = await readBinanceUsdm(new CexPublicReader({ now: () => NOW }));

    expect(answer.status).toBe("ok");
    if (answer.status !== "ok") return;
    expect(answer.rows.map((r) => [r.symbol, r.base, r.unitMultiplier, r.assetClass])).toEqual([
      ["BTCUSDT", "BTC", 1, "crypto"],
      ["1000PEPEUSDT", "PEPE", 1000, "crypto"],
      ["XAUUSDT", "XAU", 1, "unclassified"],
    ]);
    expect(answer.rows[1]).toEqual({
      venue: "binance-usdm",
      kind: "perp",
      symbol: "1000PEPEUSDT",
      base: "PEPE",
      quote: "USDT",
      unitMultiplier: 1000,
      last: 0.003633,
      changePct24h: 3.65,
      quoteVolume24h: 250000000,
      window: "rolling_24h",
      assetClass: "crypto",
      observedAt: NOW,
    });
  });

  it("answers unavailable as geo_blocked when the futures host refuses the location", async () => {
    stubRoutes({ [BINANCE_USDM_EXCHANGE_INFO_URL]: json({}, 403) });

    expect(await readBinanceUsdm(new CexPublicReader({ now: () => NOW }))).toEqual({
      venue: "binance-usdm",
      status: "unavailable",
      reason: "geo_blocked",
      detail: "HTTP 403",
      observedAt: NOW,
    });
  });

  it("answers a changed catalogue shape as invalid", async () => {
    stubRoutes({ [BINANCE_USDM_EXCHANGE_INFO_URL]: json({ symbols: [{ symbol: "BTCUSDT" }] }) });

    expect(await readBinanceUsdm(new CexPublicReader({ now: () => NOW }))).toMatchObject({
      status: "unavailable",
      reason: "invalid",
    });
  });
});
