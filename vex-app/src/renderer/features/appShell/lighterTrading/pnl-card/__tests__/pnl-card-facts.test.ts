import { describe, expect, it } from "vitest";
import type { LighterPositionRow } from "../../account-model.js";
import { canDrawPicture, pnlCardFacts } from "../pnl-card-facts.js";
import {
  headFacets,
  markAtText,
  openFor,
  pictureFileName,
  priceText,
  returnText,
  signOf,
  signedAmount,
} from "../pnl-card-words.js";

const READ_AT = Date.parse("2026-12-09T14:02:00.000Z");

const ISOLATED_LONG: LighterPositionRow = {
  marketId: 1,
  symbol: "BTC",
  side: "long",
  size: "0.25",
  entryPrice: "64000",
  value: "16250",
  unrealizedPnl: "250",
  liquidationPrice: "41000",
  initialMarginFraction: 1000,
  marginMode: "isolated",
  allocatedMargin: "1600",
  fundingPaidOut: "-0.42",
  openedAt: "2026-12-09T07:42:00.000Z",
};

const CROSS_SHORT: LighterPositionRow = {
  marketId: 2,
  symbol: "ETH",
  side: "short",
  size: "2",
  entryPrice: "3000",
  value: "6100",
  unrealizedPnl: "-100",
  liquidationPrice: "4100",
  initialMarginFraction: 500,
  marginMode: "cross",
  allocatedMargin: "0",
  fundingPaidOut: null,
  openedAt: null,
};

describe("pnlCardFacts", () => {
  it("reads an isolated long: Lighter's PnL over its allocation, the read's mark at the read's time", () => {
    const facts = pnlCardFacts({ position: ISOLATED_LONG, environment: "core", readAt: READ_AT });
    expect(facts).toMatchObject({
      unit: "USDC",
      side: "long",
      leverage: 10,
      entryPrice: 64000,
      mark: { price: 65000, at: READ_AT },
      pnl: "250",
      pnlSign: "up",
      margin: 1600,
      basis: "margin",
      fundingPaidOut: "-0.42",
      openedAt: "2026-12-09T07:42:00.000Z",
      asOf: READ_AT,
    });
    expect(facts.returnFraction).toBeCloseTo(250 / 1600, 10);
    expect(canDrawPicture(facts)).toBe(true);
  });

  it("measures a cross short against its initial margin and says so", () => {
    const facts = pnlCardFacts({ position: CROSS_SHORT, environment: "rhc", readAt: READ_AT });
    expect(facts.unit).toBe("USDG");
    expect(facts.side).toBe("short");
    expect(facts.margin).toBeCloseTo(6100 * 0.05, 10);
    expect(facts.basis).toBe("initialMargin");
    expect(facts.returnFraction).toBeCloseTo(-100 / 305, 10);
    expect(facts.pnlSign).toBe("down");
    expect(facts.mark).toEqual({ price: 3050, at: READ_AT });
  });

  it("never adds funding into the PnL or the return", () => {
    const withFunding = pnlCardFacts({ position: ISOLATED_LONG, environment: "core", readAt: READ_AT });
    const without = pnlCardFacts({
      position: { ...ISOLATED_LONG, fundingPaidOut: null },
      environment: "core",
      readAt: READ_AT,
    });
    expect(withFunding.pnl).toBe(without.pnl);
    expect(withFunding.returnFraction).toBe(without.returnFraction);
    expect(without.fundingPaidOut).toBeNull();
  });

  it("has no mark, and no picture, when the read carried no value", () => {
    const facts = pnlCardFacts({ position: { ...ISOLATED_LONG, value: null }, environment: "core", readAt: READ_AT });
    expect(facts.mark).toBeNull();
    // Lighter's PnL is still Lighter's PnL; only the picture needs the whole result.
    expect(facts.pnl).toBe("250");
    expect(canDrawPicture(facts)).toBe(false);
  });

  it("has no return without a margin, and never estimates one", () => {
    const facts = pnlCardFacts({
      position: { ...CROSS_SHORT, initialMarginFraction: null, allocatedMargin: null },
      environment: "core",
      readAt: READ_AT,
    });
    expect(facts.margin).toBeNull();
    expect(facts.returnFraction).toBeNull();
    expect(facts.basis).toBeNull();
    expect(facts.leverage).toBeNull();
    expect(canDrawPicture(facts)).toBe(false);
  });

  it("has no PnL and no return when Lighter sent no PnL", () => {
    const facts = pnlCardFacts({ position: { ...ISOLATED_LONG, unrealizedPnl: null }, environment: "core", readAt: READ_AT });
    expect(facts.pnl).toBeNull();
    expect(facts.pnlSign).toBeNull();
    expect(facts.returnFraction).toBeNull();
    expect(canDrawPicture(facts)).toBe(false);
  });

  it("keeps a missing opening time missing", () => {
    expect(pnlCardFacts({ position: CROSS_SHORT, environment: "core", readAt: READ_AT }).openedAt).toBeNull();
  });
});

describe("pnl card words", () => {
  it("reads the sign the formatter rendered, after rounding", () => {
    expect(signOf(signedAmount("1.774"))).toBe("up");
    expect(signOf(signedAmount("-0.05"))).toBe("down");
    // Rounds to zero: no sign, so no profit or loss ink.
    expect(signOf(signedAmount("0.004"))).toBe("flat");
    expect(signOf(returnText(-0.061))).toBe("down");
    expect(returnText(0.1134)).toBe("+11.3%");
    expect(returnText(0)).toBe("0.0%");
  });

  it("composes the head as Cloud does, and the cross word for a cross position", () => {
    expect(headFacets({ side: "long", symbol: "BTC", leverage: 10, marginMode: "isolated" })).toEqual(["Long BTC", "10x isolated"]);
    expect(headFacets({ side: "short", symbol: "ETH", leverage: 20, marginMode: "cross" })).toEqual(["Short ETH", "20x cross"]);
    expect(headFacets({ side: "short", symbol: "ETH", leverage: null, marginMode: "cross" })).toEqual(["Short ETH", null]);
  });

  it("says how long a position has been open at the read's time", () => {
    expect(openFor("2026-12-09T07:42:00.000Z", READ_AT)).toBe("6 h 20 min");
    expect(openFor("2026-12-07T10:02:00.000Z", READ_AT)).toBe("2 d 4 h");
    expect(openFor("2026-12-09T13:50:00.000Z", READ_AT)).toBe("12 min");
    expect(openFor("not a time", READ_AT)).toBeNull();
  });

  it("prints a mark with its read time, and its day when the read is not today", () => {
    expect(markAtText(60_850, READ_AT, READ_AT, "UTC")).toBe("60,850 at 14:02 UTC");
    expect(markAtText(60_850, READ_AT, READ_AT + 2 * 86_400_000, "UTC")).toBe("60,850 at 9 Dec, 14:02 UTC");
    expect(priceText(1388.612280701754)).toBe("1,388.6123");
  });

  it("names the file after the market and side", () => {
    expect(pictureFileName("BTC", "long")).toBe("vex-btc-long-position.png");
    expect(pictureFileName("1000PEPE/USD", "short")).toBe("vex-1000pepe-usd-short-position.png");
  });
});
