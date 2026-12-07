/**
 * The payloads below are SYNTHETIC, shaped after Binance's published spot API
 * reference (`GET /api/v3/ticker/24hr`, `GET /api/v3/exchangeInfo`). They are
 * not captures: on 2026-12-07 the build machine could not resolve
 * `data-api.binance.vision` (see `src/tools/cex-public/CexPublic.md`), so no
 * dated fixture exists yet. The live test `cex-public-live.test.ts` is where
 * the real endpoint is proven.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BINANCE_SPOT_EXCHANGE_INFO_URL,
  BINANCE_SPOT_TICKERS_URL,
  readBinanceSpot,
} from "../../tools/cex-public/binance-spot.js";
import { CexPublicReader } from "../../tools/cex-public/read.js";
import { json, stubRoutes } from "./_routes.js";

const NOW = 1_765_000_000_000;

const EXCHANGE_INFO = {
  symbols: [
    { symbol: "BTCUSDT", status: "TRADING", baseAsset: "BTC", quoteAsset: "USDT" },
    { symbol: "ETHBTC", status: "TRADING", baseAsset: "ETH", quoteAsset: "BTC" },
    { symbol: "LUNAUSDT", status: "BREAK", baseAsset: "LUNA", quoteAsset: "USDT" },
    { symbol: "DEADUSDT", status: "TRADING", baseAsset: "DEAD", quoteAsset: "USDT" },
  ],
};

const TICKERS = [
  { symbol: "BTCUSDT", lastPrice: "46712.10", priceChangePercent: "1.595", quoteVolume: "1171213983.05" },
  { symbol: "ETHBTC", lastPrice: "0.03122", priceChangePercent: "-0.20", quoteVolume: "512.3" },
  { symbol: "LUNAUSDT", lastPrice: "0.1", priceChangePercent: "50", quoteVolume: "10" },
  { symbol: "DEADUSDT", lastPrice: "0.00000000", priceChangePercent: "0", quoteVolume: "0" },
  { symbol: "NEWUSDT", lastPrice: "1", priceChangePercent: "5", quoteVolume: "100" },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readBinanceSpot", () => {
  it("keeps trading pairs only, splits base from quote, and drops a pair with no price", async () => {
    stubRoutes({
      [BINANCE_SPOT_EXCHANGE_INFO_URL]: json(EXCHANGE_INFO),
      [BINANCE_SPOT_TICKERS_URL]: json(TICKERS),
    });
    const answer = await readBinanceSpot(new CexPublicReader({ now: () => NOW }));

    expect(answer).toEqual({
      venue: "binance-spot",
      status: "ok",
      observedAt: NOW,
      rows: [
        {
          venue: "binance-spot",
          kind: "spot",
          symbol: "BTCUSDT",
          base: "BTC",
          quote: "USDT",
          unitMultiplier: 1,
          last: 46712.1,
          changePct24h: 1.595,
          quoteVolume24h: 1171213983.05,
          window: "rolling_24h",
          assetClass: "crypto",
          observedAt: NOW,
        },
        {
          venue: "binance-spot",
          kind: "spot",
          symbol: "ETHBTC",
          base: "ETH",
          quote: "BTC",
          unitMultiplier: 1,
          last: 0.03122,
          changePct24h: -0.2,
          quoteVolume24h: 512.3,
          window: "rolling_24h",
          assetClass: "crypto",
          observedAt: NOW,
        },
      ],
    });
  });

  it("reads the catalogue once an hour and the tickers once a minute", async () => {
    let t = NOW;
    const routed = stubRoutes({
      [BINANCE_SPOT_EXCHANGE_INFO_URL]: json(EXCHANGE_INFO),
      [BINANCE_SPOT_TICKERS_URL]: json(TICKERS),
    });
    const reader = new CexPublicReader({ now: () => t });

    await readBinanceSpot(reader);
    t += 60_000;
    await readBinanceSpot(reader);

    expect(routed.calls).toEqual([
      BINANCE_SPOT_EXCHANGE_INFO_URL,
      BINANCE_SPOT_TICKERS_URL,
      BINANCE_SPOT_TICKERS_URL,
    ]);
  });

  it("answers unavailable as geo_blocked when Binance refuses the location", async () => {
    stubRoutes({ [BINANCE_SPOT_EXCHANGE_INFO_URL]: json({ code: 0, msg: "restricted" }, 451) });

    expect(await readBinanceSpot(new CexPublicReader({ now: () => NOW }))).toEqual({
      venue: "binance-spot",
      status: "unavailable",
      reason: "geo_blocked",
      detail: "HTTP 451",
      observedAt: NOW,
    });
  });

  it("answers unavailable when the tickers fail after the catalogue answered", async () => {
    stubRoutes({
      [BINANCE_SPOT_EXCHANGE_INFO_URL]: json(EXCHANGE_INFO),
      [BINANCE_SPOT_TICKERS_URL]: json({ code: -1003, msg: "Too many requests" }, 429),
    });

    expect(await readBinanceSpot(new CexPublicReader({ now: () => NOW }))).toMatchObject({
      venue: "binance-spot",
      status: "unavailable",
      reason: "rate_limited",
    });
  });

  it("answers a changed ticker shape as invalid", async () => {
    stubRoutes({
      [BINANCE_SPOT_EXCHANGE_INFO_URL]: json(EXCHANGE_INFO),
      [BINANCE_SPOT_TICKERS_URL]: json({ tickers: TICKERS }),
    });

    expect(await readBinanceSpot(new CexPublicReader({ now: () => NOW }))).toMatchObject({
      status: "unavailable",
      reason: "invalid",
    });
  });
});
