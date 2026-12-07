import { afterEach, describe, expect, it, vi } from "vitest";
import { readLighter } from "../../tools/cex-public/lighter.js";
import { CexPublicReader } from "../../tools/cex-public/read.js";
import { LighterClient } from "../../tools/lighter/client.js";
import { fixtureResponse, loadVenueFixture } from "./_fixtures.js";
import { json, stubRoutes } from "./_routes.js";

const NOW = 1_765_000_000_000;
const CATALOGUE_URL = "https://mainnet.zklighter.elliot.ai/api/v1/orderBookDetails?filter=all";
const CAPTURE = loadVenueFixture("lighter-order-book-details-core-2026-12-07");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readLighter against the 2026-12-07 Core capture", () => {
  it("answers every active market, perp and spot, from one catalogue read", async () => {
    const routed = stubRoutes({ [CATALOGUE_URL]: () => fixtureResponse(CAPTURE) });
    const answer = await readLighter(new CexPublicReader({ now: () => NOW }), new LighterClient());

    expect(routed.calls).toEqual([CATALOGUE_URL]);
    expect(answer.status).toBe("ok");
    if (answer.status !== "ok") return;
    // 216 active perps and 11 active spot markets were captured; six active
    // perps had no trade price yet and make no row.
    expect(answer.rows.filter((r) => r.kind === "perp")).toHaveLength(210);
    expect(answer.rows.filter((r) => r.kind === "spot")).toHaveLength(11);
    expect(answer.rows.some((r) => r.symbol === "WHEAT")).toBe(false);
    expect(answer.rows.some((r) => r.symbol.endsWith("_DELISTED"))).toBe(false);
  });

  it("keeps Lighter's percent change, quote volume and price as they were captured", async () => {
    stubRoutes({ [CATALOGUE_URL]: () => fixtureResponse(CAPTURE) });
    const answer = await readLighter(new CexPublicReader({ now: () => NOW }), new LighterClient());
    if (answer.status !== "ok") throw new Error("expected rows");

    expect(answer.rows.find((r) => r.symbol === "BTC")).toEqual({
      venue: "lighter",
      kind: "perp",
      symbol: "BTC",
      base: "BTC",
      quote: "USD",
      unitMultiplier: 1,
      last: 46594.1,
      changePct24h: 0.41596620543988966,
      quoteVolume24h: 1092280324.699584,
      window: "rolling_24h",
      assetClass: "unclassified",
      observedAt: NOW,
    });
    expect(answer.rows.find((r) => r.symbol === "ETH/USDC")).toMatchObject({
      kind: "spot",
      base: "ETH",
      quote: "USDC",
      last: 1455.16,
      changePct24h: 1.389334039380722,
    });
  });

  it("reads 1000PEPE as PEPE times 1000", async () => {
    stubRoutes({ [CATALOGUE_URL]: () => fixtureResponse(CAPTURE) });
    const answer = await readLighter(new CexPublicReader({ now: () => NOW }), new LighterClient());
    if (answer.status !== "ok") throw new Error("expected rows");

    expect(answer.rows.find((r) => r.symbol === "1000PEPE")).toMatchObject({
      base: "PEPE",
      unitMultiplier: 1000,
      last: 0.003603,
    });
  });

  it("marks verified stock perpetuals as stocks and leaves the rest unclassified", async () => {
    stubRoutes({ [CATALOGUE_URL]: () => fixtureResponse(CAPTURE) });
    const answer = await readLighter(new CexPublicReader({ now: () => NOW }), new LighterClient());
    if (answer.status !== "ok") throw new Error("expected rows");

    expect(answer.rows.find((r) => r.symbol === "NVDA")).toMatchObject({
      assetClass: "stock",
      base: "NVDA",
      changePct24h: -6.185441382029318,
    });
    const stocks = answer.rows.filter((r) => r.assetClass === "stock").map((r) => r.symbol);
    expect(stocks).toContain("TSLA");
    expect(stocks).not.toContain("BTC");
    expect(answer.rows.filter((r) => r.assetClass === "crypto")).toHaveLength(0);
  });
});

describe("readLighter when Lighter does not answer", () => {
  it("answers a rate limit as rate_limited", async () => {
    stubRoutes({ [CATALOGUE_URL]: () => json({ code: 429, message: "too many" }, 429) });

    expect(await readLighter(new CexPublicReader({ now: () => NOW }), new LighterClient())).toMatchObject({
      venue: "lighter",
      status: "unavailable",
      reason: "rate_limited",
      observedAt: NOW,
    });
  });

  it("answers a refused location as geo_blocked", async () => {
    stubRoutes({ [CATALOGUE_URL]: () => json({}, 403) });

    expect(await readLighter(new CexPublicReader({ now: () => NOW }), new LighterClient())).toMatchObject({
      venue: "lighter",
      status: "unavailable",
      reason: "geo_blocked",
      detail: "HTTP 403",
    });
  });

  it("answers a changed catalogue shape as invalid", async () => {
    stubRoutes({ [CATALOGUE_URL]: () => json({ code: 200, order_book_details: "nope" }) });

    expect(await readLighter(new CexPublicReader({ now: () => NOW }), new LighterClient())).toMatchObject({
      venue: "lighter",
      status: "unavailable",
      reason: "invalid",
    });
  });

  it("answers an unreachable host as network", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));

    expect(await readLighter(new CexPublicReader({ now: () => NOW }), new LighterClient())).toMatchObject({
      venue: "lighter",
      status: "unavailable",
      reason: "network",
    });
  });
});
