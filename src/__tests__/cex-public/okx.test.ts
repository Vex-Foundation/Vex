/**
 * The payloads below are SYNTHETIC, shaped after OKX's published v5 API
 * reference (`GET /api/v5/market/tickers`). They are not captures: on
 * 2026-12-07 the build machine could not resolve `www.okx.com` (see
 * `src/tools/cex-public/CexPublic.md`), so no dated fixture exists yet. The
 * live test `cex-public-live.test.ts` is where the real endpoint is proven.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { okxTickersUrl, readOkx } from "../../tools/cex-public/okx.js";
import { CexPublicReader } from "../../tools/cex-public/read.js";
import { json, stubRoutes } from "./_routes.js";

const NOW = 1_765_000_000_000;

const SPOT = json({
  code: "0",
  msg: "",
  data: [
    { instType: "SPOT", instId: "BTC-USDT", last: "46800", open24h: "46000", sodUtc0: "46500", volCcy24h: "700000000", vol24h: "15000", ts: "1765000000000" },
    { instType: "SPOT", instId: "NEW-USDT", last: "", open24h: "", sodUtc0: "", volCcy24h: "0", vol24h: "0", ts: "1765000000000" },
  ],
});

const SWAP = json({
  code: "0",
  msg: "",
  data: [
    { instType: "SWAP", instId: "ETH-USDT-SWAP", last: "1500", open24h: "1600", sodUtc0: "1550", volCcy24h: "200000", vol24h: "2000000", ts: "1765000000000" },
    { instType: "SWAP", instId: "BTC-USD-SWAP", last: "46800", open24h: "46800", sodUtc0: "46500", volCcy24h: "1000", vol24h: "468000", ts: "1765000000000" },
  ],
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readOkx", () => {
  it("computes the change from open24h and turns SWAP base volume into quote volume", async () => {
    stubRoutes({ [okxTickersUrl("SPOT")]: SPOT, [okxTickersUrl("SWAP")]: SWAP });
    const answer = await readOkx(new CexPublicReader({ now: () => NOW }));

    expect(answer.status).toBe("ok");
    if (answer.status !== "ok") return;
    expect(answer.rows.map((r) => [r.kind, r.symbol, r.base, r.quote, r.quoteVolume24h])).toEqual([
      ["spot", "BTC-USDT", "BTC", "USDT", 700000000],
      ["perp", "ETH-USDT-SWAP", "ETH", "USDT", 300000000],
      ["perp", "BTC-USD-SWAP", "BTC", "USD", 46800000],
    ]);
    expect(answer.rows[0]?.changePct24h).toBeCloseTo(1.7391304, 6);
    expect(answer.rows[1]?.changePct24h).toBeCloseTo(-6.25, 9);
    expect(answer.rows[2]?.changePct24h).toBe(0);
    expect(answer.rows.every((r) => r.venue === "okx" && r.window === "rolling_24h")).toBe(true);
  });

  it("answers unavailable for all of OKX when the swap read fails", async () => {
    stubRoutes({ [okxTickersUrl("SPOT")]: SPOT, [okxTickersUrl("SWAP")]: json({}, 451) });

    expect(await readOkx(new CexPublicReader({ now: () => NOW }))).toEqual({
      venue: "okx",
      status: "unavailable",
      reason: "geo_blocked",
      detail: "HTTP 451",
      observedAt: NOW,
    });
  });

  it("answers an error code as invalid", async () => {
    stubRoutes({ [okxTickersUrl("SPOT")]: json({ code: "50011", msg: "Too Many Requests", data: [] }) });

    expect(await readOkx(new CexPublicReader({ now: () => NOW }))).toMatchObject({
      venue: "okx",
      status: "unavailable",
      reason: "invalid",
    });
  });
});
