import { describe, expect, it } from "vitest";
import {
  alertAssetName,
  alertChainName,
  alertConditionWords,
  alertPlaceName,
  alertPriceWords,
  alertUnitWords,
  firedAlertSentence,
  formatAlertPrice,
  LOCKED_WALLET_ACTIVITY_BODY,
  shortWalletAddress,
  walletActivitySentence,
} from "../alerts-copy.js";

describe("alerts copy", () => {
  it("cuts long fractions without rounding and keeps small prices visible", () => {
    expect(formatAlertPrice("4000")).toBe("4000");
    expect(formatAlertPrice("3500.123456789")).toBe("3500.123456");
    expect(formatAlertPrice("4012.500")).toBe("4012.5");
    expect(formatAlertPrice("0.000012345678901")).toBe("0.0000123456");
  });

  it("names chains as people say them", () => {
    expect(alertChainName("solana")).toBe("Solana");
    expect(alertChainName("base")).toBe("Base");
  });

  it("words every condition", () => {
    expect(alertConditionWords("above", "4000")).toBe("above $4000");
    expect(alertConditionWords("below", "2.5")).toBe("below $2.5");
    expect(alertConditionWords("rises_pct", "5")).toBe("rises 5%");
    expect(alertConditionWords("falls_pct", "12.5")).toBe("falls 12.5%");
  });

  it("writes one sentence per fired alert, with the note after it", () => {
    const base = { label: "WETH", chain: "base", value: "5", triggeredPrice: "3675", note: null };
    expect(firedAlertSentence({ ...base, condition: "rises_pct" })).toBe("WETH on Base rose 5%, at $3675.");
    expect(firedAlertSentence({ ...base, condition: "falls_pct", note: "  check it  " })).toBe(
      "WETH on Base fell 5%, at $3675. Note: check it",
    );
  });

  it("keeps a token's words exactly as before when given its kind", () => {
    const token = { label: "WETH", chain: "base", assetKind: "token" as const, quoteAsset: null, bundleSize: null };
    expect(alertConditionWords("above", "4000", token)).toBe("above $4000");
    expect(firedAlertSentence({ ...token, condition: "above", value: "4000", triggeredPrice: "4012.5", note: null })).toBe(
      "WETH on Base went above $4000, at $4012.5.",
    );
  });
});

describe("alerts copy on Lighter markets", () => {
  const btc = { label: "BTC", chain: "rhc", assetKind: "lighter_perp" as const, quoteAsset: "USDG", bundleSize: null };
  const spot = { label: "ETH/USDC", chain: "core", assetKind: "lighter_spot" as const, quoteAsset: "USDC", bundleSize: null };
  const pepe = { label: "1000PEPE", chain: "core", assetKind: "lighter_perp" as const, quoteAsset: "USDC", bundleSize: 1000 };

  it("names the venue, environment and product", () => {
    expect(alertAssetName(btc)).toBe("BTC perp");
    expect(alertAssetName(spot)).toBe("ETH/USDC spot");
    expect(alertPlaceName(btc)).toBe("Lighter RHC");
    expect(alertPlaceName(spot)).toBe("Lighter Core");
  });

  it("writes prices in the quote asset, never with $", () => {
    expect(alertPriceWords("100000", btc)).toBe("100000 USDG");
    expect(alertConditionWords("above", "100000", btc)).toBe("above 100000 USDG");
    expect(alertConditionWords("rises_pct", "0.1", btc)).toBe("rises 0.1%");
    const sentence = firedAlertSentence({ ...btc, condition: "above", value: "100000", triggeredPrice: "100012.5", note: null });
    expect(sentence).toBe("BTC perp on Lighter RHC went above 100000 USDG, at 100012.5 USDG.");
    expect(sentence).not.toContain("$");
    expect(firedAlertSentence({ ...spot, condition: "falls_pct", value: "2", triggeredPrice: "1432.1", note: "buy?" })).toBe(
      "ETH/USDC spot on Lighter Core fell 2%, at 1432.1 USDC. Note: buy?",
    );
  });

  it("states a bundled market's unit", () => {
    expect(alertUnitWords(pepe)).toBe("per 1,000 PEPE");
    expect(alertUnitWords(btc)).toBeNull();
    expect(alertConditionWords("below", "0.0035", pepe)).toBe("below 0.0035 USDC per 1,000 PEPE");
    expect(firedAlertSentence({ ...pepe, condition: "below", value: "0.0035", triggeredPrice: "0.00349", note: null })).toBe(
      "1000PEPE perp on Lighter Core went below 0.0035 USDC, at 0.00349 USDC (per 1,000 PEPE).",
    );
  });

  it("gives a token no unit, whatever bundle size it is handed", () => {
    expect(alertUnitWords({ label: "WETH", chain: "base", bundleSize: 1000 })).toBeNull();
  });
});

describe("followed wallet copy", () => {
  const EVM = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

  it("says the count, the direction and the chain, with the user's label", () => {
    expect(walletActivitySentence({ chain: "base", address: EVM, label: "Vitalik", count: 3, capped: false, direction: "received" })).toBe(
      "Vitalik on Base: 3 new transactions, the newest received.",
    );
    expect(walletActivitySentence({ chain: "ethereum", address: EVM, label: "Vitalik", count: 1, capped: false, direction: "sent" })).toBe(
      "Vitalik on Ethereum: 1 new transaction, the newest sent.",
    );
    expect(walletActivitySentence({ chain: "base", address: EVM, label: "Me", count: 2, capped: false, direction: "self" })).toBe(
      "Me on Base: 2 new transactions, the newest to itself.",
    );
  });

  it("says 50+ for a lower bound, and no direction on Solana", () => {
    expect(
      walletActivitySentence({ chain: "solana", address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", label: null, count: 50, capped: true, direction: null }),
    ).toBe("9WzDXw...AWWM on Solana: 50+ new transactions.");
  });

  it("shortens an address with no label", () => {
    expect(shortWalletAddress(EVM)).toBe("0xd8dA...6045");
    expect(walletActivitySentence({ chain: "base", address: EVM, label: null, count: 2, capped: false, direction: "sent" })).toContain(
      "0xd8dA...6045 on Base",
    );
  });

  it("keeps the locked text free of any wallet detail", () => {
    expect(LOCKED_WALLET_ACTIVITY_BODY).toBe("A wallet you follow made new transactions. Unlock Vex to see it.");
    expect(LOCKED_WALLET_ACTIVITY_BODY).not.toMatch(/0x|\d/);
  });
});
