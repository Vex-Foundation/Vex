/**
 * The spending-limits pricer's honesty rules (`engine/spend/pricing.ts`):
 * a missing token is unpriced and never the native coin, a zero price is a
 * missing price, and a raw amount is priced only with verified decimals.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const dexPrice = vi.fn<(address: string) => unknown>();
const khalaniInfo = vi.fn<(address: string) => unknown>();
const solanaPrice = vi.fn<(mint: string) => unknown>();

vi.mock("@tools/khalani/balance-price-enrichment.js", () => ({
  enrichKhalaniBalancePrices: async (rows: Array<{ address: string }>) => ({
    rows: rows.map((row) => ({ token: { extensions: { price: { usd: dexPrice(row.address) } } } })),
  }),
}));
vi.mock("@vex-agent/tools/protocols/khalani/handlers/bridge-usd.js", () => ({
  resolveKhalaniTokenInfo: async (address: string) => khalaniInfo(address),
}));
vi.mock("@vex-agent/alerts/prices.js", () => ({
  pricedAssetKey: (asset: { address: string }) => asset.address,
  priceAssets: async (assets: Array<{ address: string }>) => ({
    quotes: new Map(assets.map((asset) => [asset.address, { price: solanaPrice(asset.address) }])),
  }),
}));

const pricing = await import("@vex-agent/engine/spend/pricing.js");

const NATIVE_PLACEHOLDER = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const TOKEN = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

beforeEach(() => {
  dexPrice.mockReset().mockReturnValue(undefined);
  khalaniInfo.mockReset().mockReturnValue(null);
  solanaPrice.mockReset().mockReturnValue(undefined);
});

describe("a missing token is unpriced, never native (review C3)", () => {
  it("EVM: null, empty and whitespace tokens price nothing and look nothing up", async () => {
    dexPrice.mockReturnValue(3_000);
    for (const token of [null, "", "   "]) {
      expect(await pricing.priceEvmHumanAmountUsd(8453, token, "1")).toBeNull();
      expect(await pricing.priceEvmRawAmountUsd(8453, token, "1000000000000000000", 18)).toBeNull();
    }
    expect(pricing.isEvmNativeToken(null)).toBe(false);
    expect(pricing.isEvmNativeToken("")).toBe(false);
    expect(dexPrice).not.toHaveBeenCalled();
  });

  it("EVM: the native coin is priced when it is NAMED", async () => {
    dexPrice.mockReturnValue(3_000);
    expect(await pricing.priceEvmHumanAmountUsd(8453, pricing.EVM_NATIVE, "0.5")).toBe(1_500);
    expect(dexPrice).toHaveBeenLastCalledWith(NATIVE_PLACEHOLDER);
    expect(await pricing.priceEvmNativeRawAmountUsd(8453, "2000000000000000000")).toBe(6_000);
  });

  it("Solana: a missing token is unpriced, SOL is priced when named", async () => {
    solanaPrice.mockReturnValue(150);
    expect(await pricing.priceSolanaHumanAmountUsd(null, "2")).toBeNull();
    expect(await pricing.priceSolanaRawAmountUsd(null, "2000000000")).toBeNull();
    expect(pricing.resolveSolanaMint(null)).toBeNull();
    expect(await pricing.priceSolanaHumanAmountUsd(pricing.SOLANA_NATIVE, "2")).toBe(300);
  });
});

describe("a price must be above zero", () => {
  it("a provider's 0 is a missing price, and the next source is asked", async () => {
    dexPrice.mockReturnValue("0");
    khalaniInfo.mockReturnValue({ priceUsd: "0", decimals: 6 });
    expect(await pricing.priceEvmHumanAmountUsd(8453, TOKEN, "100")).toBeNull();
    expect(khalaniInfo).toHaveBeenCalled();
    khalaniInfo.mockReturnValue({ priceUsd: "1.0", decimals: 6 });
    expect(await pricing.priceEvmHumanAmountUsd(8453, TOKEN, "100")).toBe(100);
  });

  it("a zero Solana price is unpriced", async () => {
    solanaPrice.mockReturnValue(0);
    expect(await pricing.priceSolanaHumanAmountUsd(pricing.SOLANA_NATIVE, "1")).toBeNull();
  });

  it("a zero AMOUNT is still $0", () => {
    expect(pricing.usdOfHumanAmount("0", 3_000)).toBe(0);
    expect(pricing.usdOfHumanAmount("1", 0)).toBeNull();
  });
});

describe("raw amounts use verified decimals only", () => {
  it("never reads decimals from a provider token search", async () => {
    dexPrice.mockReturnValue(1);
    // The provider would say 18; the caller verified 6.
    khalaniInfo.mockReturnValue({ priceUsd: "1", decimals: 18 });
    expect(await pricing.priceEvmRawAmountUsd(8453, TOKEN, "250000000", 6)).toBe(250);
    expect(khalaniInfo).not.toHaveBeenCalled();
  });

  it("no verified decimals is unpriced", async () => {
    dexPrice.mockReturnValue(1);
    expect(await pricing.priceEvmRawAmountUsd(8453, TOKEN, "250000000", null)).toBeNull();
    expect(dexPrice).not.toHaveBeenCalled();
  });

  it("an unknown Solana mint has no verified decimals: unpriced", async () => {
    solanaPrice.mockReturnValue(2);
    expect(await pricing.priceSolanaRawAmountUsd("So11111111111111111111111111111111111111113", "1000")).toBeNull();
  });
});
