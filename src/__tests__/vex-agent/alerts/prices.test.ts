import { describe, expect, it, vi } from "vitest";

import { allFailed, priceAssets, pricedAssetKey, pricedAssetOfRow, type PricedAsset } from "@vex-agent/alerts/prices.js";
import type { LighterQuote, PriceLighterResult } from "@vex-agent/alerts/lighter-price-source.js";
import type { PriceTokensResult, TokenQuote } from "@vex-agent/alerts/price-source.js";

const WETH = "0x4200000000000000000000000000000000000006";
const TOKEN_KEY = `base:${WETH}`;

const TOKEN_QUOTE: TokenQuote = {
  assetKey: TOKEN_KEY,
  priceUsd: "3500.25",
  price: { units: 350025n, scale: 2 },
  change24hPct: -1.25,
  pairAddress: "0xpool",
  dexId: "uniswap",
  symbol: "WETH",
};

const BTC_QUOTE: LighterQuote = {
  assetKey: "lighter:rhc:1",
  environment: "rhc",
  marketId: 1,
  kind: "lighter_perp",
  symbol: "BTC",
  price: "90100",
  priceDecimal: { units: 90100n, scale: 0 },
  priceKind: "mark",
  quoteAsset: "USDG",
  change24hPct: 0.5,
};

const TOKEN: PricedAsset = { kind: "token", chain: "base", address: WETH };
const BTC: PricedAsset = { kind: "lighter_perp", environment: "rhc", marketId: 1, symbol: "BTC" };
const ETH_SPOT: PricedAsset = { kind: "lighter_spot", environment: "core", marketId: 2048, symbol: "ETH/USDC" };

function sources(over: { tokens?: Partial<PriceTokensResult>; lighter?: Partial<PriceLighterResult> } = {}) {
  const priceTokens = vi.fn(async (): Promise<PriceTokensResult> => ({
    quotes: new Map([[TOKEN_KEY, TOKEN_QUOTE]]),
    failed: [],
    ...over.tokens,
  }));
  const priceLighter = vi.fn(async (): Promise<PriceLighterResult> => ({
    quotes: new Map([["lighter:rhc:1", BTC_QUOTE]]),
    failed: [],
    ...over.lighter,
  }));
  return { priceTokens, priceLighter };
}

describe("priceAssets", () => {
  it("prices tokens and Lighter markets into one map keyed by asset key", async () => {
    const fake = sources();
    const result = await priceAssets([TOKEN, BTC], fake);
    expect(fake.priceTokens).toHaveBeenCalledWith([{ chain: "base", address: WETH }], {});
    expect(fake.priceLighter).toHaveBeenCalledWith([BTC], {});
    expect(result.quotes.get(TOKEN_KEY)).toEqual({
      source: "dex",
      assetKey: TOKEN_KEY,
      price: "3500.25",
      priceDecimal: { units: 350025n, scale: 2 },
      quoteAsset: "USD",
      priceKind: "dex",
      change24hPct: -1.25,
      symbol: "WETH",
      pairAddress: "0xpool",
      dexId: "uniswap",
    });
    expect(result.quotes.get("lighter:rhc:1")).toMatchObject({
      source: "lighter",
      price: "90100",
      quoteAsset: "USDG",
      priceKind: "mark",
      marketId: 1,
      environment: "rhc",
      symbol: "BTC",
    });
    expect(result.failed).toEqual({ dex: [], lighter: [] });
  });

  it("calls neither source for an empty list, and only the one that has assets", async () => {
    const none = sources();
    await priceAssets([], none);
    expect(none.priceTokens).not.toHaveBeenCalled();
    expect(none.priceLighter).not.toHaveBeenCalled();

    const onlyLighter = sources();
    await priceAssets([BTC, ETH_SPOT], onlyLighter);
    expect(onlyLighter.priceTokens).not.toHaveBeenCalled();
    expect(onlyLighter.priceLighter).toHaveBeenCalledTimes(1);
  });

  it("runs the two sources in parallel", async () => {
    let releaseTokens: () => void = () => undefined;
    const order: string[] = [];
    const priceTokens = vi.fn(() => new Promise<PriceTokensResult>((resolve) => {
      order.push("tokens started");
      releaseTokens = () => resolve({ quotes: new Map(), failed: [] });
    }));
    const priceLighter = vi.fn(async (): Promise<PriceLighterResult> => {
      order.push("lighter started");
      releaseTokens();
      return { quotes: new Map(), failed: [] };
    });
    await priceAssets([TOKEN, BTC], { priceTokens, priceLighter });
    expect(order).toEqual(["tokens started", "lighter started"]);
  });

  it("keeps failures per source", async () => {
    const fake = sources({
      tokens: { quotes: new Map(), failed: [TOKEN_KEY] },
      lighter: { quotes: new Map(), failed: ["lighter:rhc:1"] },
    });
    const result = await priceAssets([TOKEN, BTC], fake);
    expect(result.failed).toEqual({ dex: [TOKEN_KEY], lighter: ["lighter:rhc:1"] });
    expect(allFailed(result)).toEqual([TOKEN_KEY, "lighter:rhc:1"].sort());
    expect(result.quotes.size).toBe(0);
  });

  it("passes the caller's signal to both sources", async () => {
    const fake = sources();
    const controller = new AbortController();
    await priceAssets([TOKEN, BTC], { ...fake, signal: controller.signal });
    expect(fake.priceTokens).toHaveBeenCalledWith(expect.any(Array), { signal: controller.signal });
    expect(fake.priceLighter).toHaveBeenCalledWith(expect.any(Array), { signal: controller.signal });
  });
});

describe("pricedAssetOfRow and pricedAssetKey", () => {
  it("reads a token row and a Lighter row back as the assets they price as", () => {
    expect(pricedAssetOfRow({ assetKind: "token", chain: "base", address: WETH, label: "WETH" })).toEqual(TOKEN);
    expect(pricedAssetOfRow({ assetKind: "lighter_perp", chain: "rhc", address: "1", label: "BTC" })).toEqual(BTC);
    expect(pricedAssetOfRow({ assetKind: "lighter_spot", chain: "core", address: "2048", label: "ETH/USDC" })).toEqual(ETH_SPOT);
  });

  it("refuses a Lighter row whose columns do not name a market", () => {
    expect(pricedAssetOfRow({ assetKind: "lighter_perp", chain: "base", address: "1", label: "BTC" })).toBeNull();
    expect(pricedAssetOfRow({ assetKind: "lighter_perp", chain: "rhc", address: "0x1", label: "BTC" })).toBeNull();
  });

  it("keys each asset the way its rows are keyed", () => {
    expect(pricedAssetKey(TOKEN)).toBe(TOKEN_KEY);
    expect(pricedAssetKey(BTC)).toBe("lighter:rhc:1");
  });
});
