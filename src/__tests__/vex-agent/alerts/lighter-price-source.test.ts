import { describe, expect, it, vi } from "vitest";

import {
  decimalTextFromNumber,
  lighterAssetKey,
  lighterQuoteAsset,
  priceLighterMarkets,
  type LighterCatalogueClient,
  type LighterPriceAsset,
} from "@vex-agent/alerts/lighter-price-source.js";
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
    last_trade_price: 90010.5,
    daily_price_change: -1.25,
    mark_price: "90000.1",
    ...over,
  };
}

const CORE: LighterMarketDetailsResponse = {
  code: 200,
  order_book_details: [
    detail({ symbol: "BTC", market_id: 1 }),
    detail({ symbol: "1000PEPE", market_id: 4, mark_price: "0.004321", last_trade_price: 0.0043 }),
    detail({ symbol: "DEAD", market_id: 9, status: "inactive" }),
    detail({ symbol: "NOMARK", market_id: 10, mark_price: null }),
  ],
  spot_order_book_details: [
    detail({ symbol: "ETH/USDC", market_id: 2048, market_type: "spot", mark_price: undefined, last_trade_price: 1461.59, daily_price_change: 1.03 }),
    detail({ symbol: "ZERO/USDC", market_id: 2049, market_type: "spot", mark_price: undefined, last_trade_price: 0 }),
  ],
};

const RHC: LighterMarketDetailsResponse = {
  code: 200,
  order_book_details: [detail({ symbol: "BTC", market_id: 1, mark_price: "90100" })],
  spot_order_book_details: [
    detail({ symbol: "TSLA/USDG", market_id: 2055, market_type: "spot", mark_price: undefined, last_trade_price: 374.45 }),
  ],
};

function client(answers: Partial<Record<LighterEnvironment, LighterMarketDetailsResponse | Error>>): {
  readonly client: LighterCatalogueClient;
  readonly calls: Array<[LighterEnvironment, unknown]>;
} {
  const calls: Array<[LighterEnvironment, unknown]> = [];
  return {
    calls,
    client: {
      getAllMarketDetails: vi.fn(async (environment: LighterEnvironment, params?: unknown) => {
        calls.push([environment, params]);
        const answer = answers[environment];
        if (answer === undefined || answer instanceof Error) throw answer ?? new Error("no answer");
        return answer;
      }),
    },
  };
}

const perp = (environment: LighterEnvironment, marketId: number, symbol: string): LighterPriceAsset => ({
  kind: "lighter_perp",
  environment,
  marketId,
  symbol,
});
const spot = (environment: LighterEnvironment, marketId: number, symbol: string): LighterPriceAsset => ({
  kind: "lighter_spot",
  environment,
  marketId,
  symbol,
});

describe("priceLighterMarkets", () => {
  it("reads each environment's whole catalogue once, however many markets it prices", async () => {
    const fake = client({ core: CORE, rhc: RHC });
    await priceLighterMarkets(
      [perp("core", 1, "BTC"), perp("core", 4, "1000PEPE"), spot("core", 2048, "ETH/USDC"), perp("rhc", 1, "BTC"), perp("core", 1, "BTC")],
      { client: fake.client },
    );
    expect(fake.calls.sort()).toEqual([
      ["core", { filter: "all" }],
      ["rhc", { filter: "all" }],
    ]);
  });

  it("makes no call when there is nothing to price", async () => {
    const fake = client({});
    const result = await priceLighterMarkets([], { client: fake.client });
    expect(fake.calls).toEqual([]);
    expect(result.quotes.size).toBe(0);
  });

  it("prices a perp at mark and a spot market at its last trade, in the market's quote asset", async () => {
    const fake = client({ core: CORE, rhc: RHC });
    const result = await priceLighterMarkets(
      [perp("core", 1, "BTC"), spot("core", 2048, "ETH/USDC"), perp("rhc", 1, "BTC"), spot("rhc", 2055, "TSLA/USDG")],
      { client: fake.client },
    );
    expect(result.failed).toEqual([]);
    expect(result.quotes.get("lighter:core:1")).toMatchObject({
      price: "90000.1",
      priceKind: "mark",
      quoteAsset: "USDC",
      change24hPct: -1.25,
      symbol: "BTC",
      kind: "lighter_perp",
    });
    expect(result.quotes.get("lighter:core:2048")).toMatchObject({ price: "1461.59", priceKind: "last_trade", quoteAsset: "USDC", change24hPct: 1.03 });
    expect(result.quotes.get("lighter:rhc:1")).toMatchObject({ price: "90100", priceKind: "mark", quoteAsset: "USDG" });
    expect(result.quotes.get("lighter:rhc:2055")).toMatchObject({ price: "374.45", quoteAsset: "USDG" });
    expect(result.quotes.get("lighter:core:1")?.priceDecimal).toEqual({ units: 900001n, scale: 1 });
  });

  it("gives no price to a missing, inactive, wrong-type, renamed or unpriced market", async () => {
    const fake = client({ core: CORE });
    const result = await priceLighterMarkets(
      [
        perp("core", 777, "GONE"),
        perp("core", 9, "DEAD"),
        spot("core", 1, "BTC"),
        perp("core", 2048, "ETH/USDC"),
        perp("core", 4, "PEPE"),
        perp("core", 10, "NOMARK"),
        spot("core", 2049, "ZERO/USDC"),
      ],
      { client: fake.client },
    );
    expect(result.quotes.size).toBe(0);
    expect(result.failed).toEqual([]);
  });

  it("never falls back to the last trade for a perp", async () => {
    const fake = client({ core: CORE });
    const result = await priceLighterMarkets([perp("core", 10, "NOMARK")], { client: fake.client });
    expect(result.quotes.has("lighter:core:10")).toBe(false);
  });

  it("lists only the failed environment's keys as failed", async () => {
    const fake = client({ core: CORE, rhc: new Error("rhc down") });
    const result = await priceLighterMarkets(
      [perp("core", 1, "BTC"), perp("rhc", 1, "BTC"), spot("rhc", 2055, "TSLA/USDG")],
      { client: fake.client },
    );
    expect(result.quotes.has("lighter:core:1")).toBe(true);
    expect(result.failed).toEqual(["lighter:rhc:1", "lighter:rhc:2055"]);
  });

  it("treats a catalogue answered with a non-200 code as a failed read", async () => {
    const fake = client({ core: { ...CORE, code: 500 } });
    const result = await priceLighterMarkets([perp("core", 1, "BTC")], { client: fake.client });
    expect(result.failed).toEqual(["lighter:core:1"]);
  });

  it("passes the caller's signal to the read", async () => {
    const getAllMarketDetails = vi.fn(async () => CORE);
    const controller = new AbortController();
    await priceLighterMarkets([perp("core", 1, "BTC")], { client: { getAllMarketDetails }, signal: controller.signal });
    expect(getAllMarketDetails).toHaveBeenCalledWith("core", { filter: "all" }, { signal: controller.signal });
  });
});

describe("decimalTextFromNumber", () => {
  it("writes plain notation and expands exponents exactly", () => {
    expect(decimalTextFromNumber(1461.59)).toBe("1461.59");
    expect(decimalTextFromNumber(0.0043)).toBe("0.0043");
    expect(decimalTextFromNumber(1.23e-7)).toBe("0.000000123");
    expect(decimalTextFromNumber(5e-7)).toBe("0.0000005");
    expect(decimalTextFromNumber(1e21)).toBe("1000000000000000000000");
    expect(decimalTextFromNumber(1.5e22)).toBe("15000000000000000000000");
    expect(decimalTextFromNumber(0)).toBe("0");
  });

  it("refuses what is not a finite non-negative number", () => {
    expect(decimalTextFromNumber(-1)).toBeNull();
    expect(decimalTextFromNumber(Number.NaN)).toBeNull();
    expect(decimalTextFromNumber(Number.POSITIVE_INFINITY)).toBeNull();
    expect(decimalTextFromNumber("1.5")).toBeNull();
    expect(decimalTextFromNumber(undefined)).toBeNull();
  });
});

describe("lighterQuoteAsset and lighterAssetKey", () => {
  it("names USDC on Core perps, USDG on RHC perps and the symbol's quote on spot", () => {
    expect(lighterQuoteAsset("core", "lighter_perp", "BTC")).toBe("USDC");
    expect(lighterQuoteAsset("rhc", "lighter_perp", "BTC")).toBe("USDG");
    expect(lighterQuoteAsset("core", "lighter_spot", "ETH/USDC")).toBe("USDC");
    expect(lighterQuoteAsset("rhc", "lighter_spot", "TSLA/USDG")).toBe("USDG");
    expect(lighterQuoteAsset("core", "lighter_spot", "ETH")).toBeNull();
    expect(lighterQuoteAsset("core", "lighter_spot", "ETH/US DC")).toBeNull();
  });

  it("keys a market by environment and id", () => {
    expect(lighterAssetKey("rhc", 4120)).toBe("lighter:rhc:4120");
  });
});
