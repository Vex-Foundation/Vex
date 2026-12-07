import { describe, expect, it, vi } from "vitest";

import { resolveLighterMarket } from "@vex-agent/alerts/lighter-market.js";
import type { LighterCatalogueClient } from "@vex-agent/alerts/lighter-price-source.js";
import type { LighterEnvironment } from "@tools/lighter/constants.js";
import type { LighterMarketDetail, LighterMarketDetailsResponse } from "@tools/lighter/types.js";

function detail(over: Partial<LighterMarketDetail>): LighterMarketDetail {
  return {
    symbol: "BTC",
    market_id: 1,
    market_type: "perp",
    base_asset_id: 0,
    quote_asset_id: 0,
    status: "active",
    taker_fee: "0",
    maker_fee: "0",
    liquidation_fee: "0",
    min_base_amount: "0.0001",
    min_quote_amount: "10",
    supported_size_decimals: 5,
    supported_price_decimals: 1,
    supported_quote_decimals: 6,
    order_quote_limit: "0",
    is_maker_fee_enabled: false,
    is_taker_fee_enabled: false,
    mark_price: "90000",
    ...over,
  };
}

const CATALOGUES: Record<LighterEnvironment, LighterMarketDetailsResponse> = {
  core: {
    code: 200,
    order_book_details: [
      detail({ symbol: "BTC", market_id: 1 }),
      detail({ symbol: "1000PEPE", market_id: 4 }),
      detail({ symbol: "1000TOSHI", market_id: 81, status: "inactive" }),
      detail({ symbol: "ETH", market_id: 0 }),
    ],
    spot_order_book_details: [detail({ symbol: "ETH/USDC", market_id: 2048, market_type: "spot", mark_price: null })],
  },
  rhc: {
    code: 200,
    order_book_details: [
      detail({ symbol: "BTC", market_id: 1 }),
      detail({ symbol: "1000PEPE", market_id: 4120 }),
      // A relisted symbol: the old row is inactive, the new one trades.
      detail({ symbol: "XAU", market_id: 7, status: "inactive" }),
      detail({ symbol: "XAU", market_id: 40 }),
    ],
    spot_order_book_details: [detail({ symbol: "ETH/USDG", market_id: 2048, market_type: "spot", mark_price: null })],
  },
};

function client(down: LighterEnvironment[] = []): LighterCatalogueClient {
  return {
    getAllMarketDetails: vi.fn(async (environment: LighterEnvironment) => {
      if (down.includes(environment)) throw new Error("down");
      return CATALOGUES[environment];
    }),
  };
}

describe("resolveLighterMarket", () => {
  it("resolves a perp by symbol without regard to case, with its quote asset per environment", async () => {
    expect(await resolveLighterMarket({ environment: "core", market: "btc" }, { client: client() })).toEqual({
      ok: true,
      environment: "core",
      marketId: 1,
      symbol: "BTC",
      kind: "lighter_perp",
      quoteAsset: "USDC",
      assetKey: "lighter:core:1",
      bundle: null,
    });
    expect(await resolveLighterMarket({ environment: "RHC", market: " BTC " }, { client: client() })).toMatchObject({
      ok: true,
      environment: "rhc",
      kind: "lighter_perp",
      quoteAsset: "USDG",
      assetKey: "lighter:rhc:1",
    });
  });

  it("takes spot from the catalogue's market type and the quote from the pair", async () => {
    expect(await resolveLighterMarket({ environment: "core", market: "eth/usdc" }, { client: client() })).toMatchObject({
      ok: true,
      symbol: "ETH/USDC",
      kind: "lighter_spot",
      quoteAsset: "USDC",
      marketId: 2048,
    });
    expect(await resolveLighterMarket({ environment: "rhc", market: "ETH/USDG" }, { client: client() })).toMatchObject({
      ok: true,
      kind: "lighter_spot",
      quoteAsset: "USDG",
    });
    // The perp and the spot market are told apart by their names.
    expect(await resolveLighterMarket({ environment: "core", market: "ETH" }, { client: client() })).toMatchObject({
      kind: "lighter_perp",
      marketId: 0,
    });
  });

  it("names the verified bundle unit, and only on the verified market", async () => {
    expect(await resolveLighterMarket({ environment: "core", market: "1000pepe" }, { client: client() })).toMatchObject({
      symbol: "1000PEPE",
      bundle: { size: 1000, base: "PEPE" },
    });
    expect(await resolveLighterMarket({ environment: "rhc", market: "1000PEPE" }, { client: client() })).toMatchObject({
      marketId: 4120,
      bundle: { size: 1000, base: "PEPE" },
    });
  });

  it("prefers the trading row when a symbol is listed twice", async () => {
    expect(await resolveLighterMarket({ environment: "rhc", market: "xau" }, { client: client() })).toMatchObject({
      ok: true,
      marketId: 40,
    });
  });

  it("refuses an unknown market, an inactive one and an unknown environment by name", async () => {
    expect(await resolveLighterMarket({ environment: "core", market: "NOPE" }, { client: client() })).toMatchObject({
      ok: false,
      reason: "unknown_market",
    });
    expect(await resolveLighterMarket({ environment: "core", market: "ETH/USDG" }, { client: client() })).toMatchObject({
      ok: false,
      reason: "unknown_market",
    });
    expect(await resolveLighterMarket({ environment: "core", market: "" }, { client: client() })).toMatchObject({
      ok: false,
      reason: "unknown_market",
    });
    expect(await resolveLighterMarket({ environment: "core", market: "1000TOSHI" }, { client: client() })).toMatchObject({
      ok: false,
      reason: "market_inactive",
    });
    const unknownEnv = client();
    expect(await resolveLighterMarket({ environment: "testnet", market: "BTC" }, { client: unknownEnv })).toMatchObject({
      ok: false,
      reason: "unsupported_chain",
    });
    expect(unknownEnv.getAllMarketDetails).not.toHaveBeenCalled();
  });

  it("says no_price when the catalogue cannot be read, and rethrows a caller's abort", async () => {
    expect(await resolveLighterMarket({ environment: "rhc", market: "BTC" }, { client: client(["rhc"]) })).toMatchObject({
      ok: false,
      reason: "no_price",
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      resolveLighterMarket({ environment: "rhc", market: "BTC" }, { client: client(["rhc"]), signal: controller.signal }),
    ).rejects.toThrow("down");
  });
});
