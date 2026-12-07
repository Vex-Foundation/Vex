import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HYPERLIQUID_INFO_URL,
  HYPERLIQUID_PERP_DEXS_BODY,
  hyperliquidMetaBody,
  readHyperliquid,
} from "../../tools/cex-public/hyperliquid.js";
import { CexPublicReader } from "../../tools/cex-public/read.js";
import { fixtureResponse, loadVenueFixture } from "./_fixtures.js";
import { json, routeKey, stubRoutes } from "./_routes.js";

const NOW = 1_765_000_000_000;
const PERP_DEXS = loadVenueFixture("hyperliquid-perp-dexs-2026-12-07");
const MAIN = loadVenueFixture("hyperliquid-meta-and-asset-ctxs-2026-12-07");
const XYZ = loadVenueFixture("hyperliquid-meta-and-asset-ctxs-xyz-2026-12-07");

const DEXS_KEY = routeKey(HYPERLIQUID_INFO_URL, HYPERLIQUID_PERP_DEXS_BODY);
const MAIN_KEY = routeKey(HYPERLIQUID_INFO_URL, hyperliquidMetaBody());
const XYZ_KEY = routeKey(HYPERLIQUID_INFO_URL, hyperliquidMetaBody("xyz"));

function capturedRoutes(): Record<string, () => Response> {
  return {
    [DEXS_KEY]: () => fixtureResponse(PERP_DEXS),
    [MAIN_KEY]: () => fixtureResponse(MAIN),
    [XYZ_KEY]: () => fixtureResponse(XYZ),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readHyperliquid against the 2026-12-07 captures", () => {
  it("sends exactly the captured request bodies, to the info endpoint only", async () => {
    expect(HYPERLIQUID_PERP_DEXS_BODY).toBe(PERP_DEXS.provenance.requestBody);
    expect(hyperliquidMetaBody()).toBe(MAIN.provenance.requestBody);
    expect(hyperliquidMetaBody("xyz")).toBe(XYZ.provenance.requestBody);

    const routed = stubRoutes(capturedRoutes());
    await readHyperliquid(new CexPublicReader({ now: () => NOW }));

    expect(routed.calls).toEqual([DEXS_KEY, MAIN_KEY, XYZ_KEY]);
    for (const call of routed.fetch.mock.calls) {
      expect(call[0]).toBe("https://api.hyperliquid.xyz/info");
      expect((call[1] as RequestInit | undefined)?.method).toBe("POST");
    }
  });

  it("answers the listed contracts of both exchanges and drops the delisted ones", async () => {
    stubRoutes(capturedRoutes());
    const answer = await readHyperliquid(new CexPublicReader({ now: () => NOW }));
    if (answer.status !== "ok") throw new Error("expected rows");

    // 235 main contracts with 56 delisted, 153 xyz contracts with 25 delisted.
    expect(answer.rows.filter((r) => r.assetClass === "crypto")).toHaveLength(179);
    expect(answer.rows.filter((r) => r.assetClass === "rwa")).toHaveLength(128);
    expect(answer.rows.some((r) => r.symbol === "MATIC")).toBe(false);
    expect(answer.rows.some((r) => r.symbol === "xyz:URANIUM")).toBe(false);
  });

  it("computes the change from the mark price over the previous day's price", async () => {
    stubRoutes(capturedRoutes());
    const answer = await readHyperliquid(new CexPublicReader({ now: () => NOW }));
    if (answer.status !== "ok") throw new Error("expected rows");

    const btc = answer.rows.find((r) => r.symbol === "BTC");
    expect(btc).toMatchObject({
      venue: "hyperliquid",
      kind: "perp",
      base: "BTC",
      quote: "USD",
      unitMultiplier: 1,
      last: 46668,
      quoteVolume24h: 4062189558.2652287483,
      window: "rolling_24h",
      assetClass: "crypto",
      observedAt: NOW,
    });
    expect(btc?.changePct24h).toBeCloseTo(((46668 - 46121) / 46121) * 100, 10);
  });

  it("reads kPEPE as PEPE times 1000 and strips the xyz prefix from a stock", async () => {
    stubRoutes(capturedRoutes());
    const answer = await readHyperliquid(new CexPublicReader({ now: () => NOW }));
    if (answer.status !== "ok") throw new Error("expected rows");

    expect(answer.rows.find((r) => r.symbol === "kPEPE")).toMatchObject({
      base: "PEPE",
      unitMultiplier: 1000,
      last: 0.0036,
    });
    const tsla = answer.rows.find((r) => r.symbol === "xyz:TSLA");
    expect(tsla).toMatchObject({ base: "TSLA", assetClass: "rwa", last: 372.38 });
    expect(tsla?.changePct24h).toBeCloseTo(((372.38 - 410.8) / 410.8) * 100, 10);
  });
});

describe("readHyperliquid when a read fails", () => {
  it("reads only the main exchange when perpDexs no longer names xyz", async () => {
    const routed = stubRoutes({
      [DEXS_KEY]: () => json([null, { name: "flx" }]),
      [MAIN_KEY]: () => fixtureResponse(MAIN),
    });
    const answer = await readHyperliquid(new CexPublicReader({ now: () => NOW }));

    expect(routed.calls).toEqual([DEXS_KEY, MAIN_KEY]);
    expect(answer.status).toBe("ok");
  });

  it("answers unavailable when the stock exchange read fails, never main alone", async () => {
    stubRoutes({ ...capturedRoutes(), [XYZ_KEY]: () => json({}, 429) });

    expect(await readHyperliquid(new CexPublicReader({ now: () => NOW }))).toMatchObject({
      venue: "hyperliquid",
      status: "unavailable",
      reason: "rate_limited",
    });
  });

  it("answers a universe and contexts of different lengths as invalid", async () => {
    stubRoutes({
      ...capturedRoutes(),
      [MAIN_KEY]: () => json([{ universe: [{ name: "BTC" }] }, []]),
    });

    expect(await readHyperliquid(new CexPublicReader({ now: () => NOW }))).toMatchObject({
      venue: "hyperliquid",
      status: "unavailable",
      reason: "invalid",
    });
  });
});
