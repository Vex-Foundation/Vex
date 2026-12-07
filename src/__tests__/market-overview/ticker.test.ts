import { describe, expect, it } from "vitest";
import {
  splitUnitMultiplier,
  tickerRowSchema,
  venueAnswerSchema,
  venueRows,
  venueUnavailable,
  type TickerRow,
} from "../../lib/market-overview/ticker.js";

const ROW: TickerRow = {
  venue: "binance-usdm",
  kind: "perp",
  symbol: "1000PEPEUSDT",
  base: "PEPE",
  quote: "USDT",
  unitMultiplier: 1000,
  last: 0.0123,
  changePct24h: -4.2,
  quoteVolume24h: 12_000_000,
  window: "rolling_24h",
  assetClass: "crypto",
  observedAt: 1_765_000_000_000,
};

describe("tickerRowSchema", () => {
  it("accepts a complete row", () => {
    expect(tickerRowSchema.parse(ROW)).toEqual(ROW);
  });

  it.each([
    ["a zero price", { last: 0 }],
    ["a negative volume", { quoteVolume24h: -1 }],
    ["a non-finite change", { changePct24h: Number.POSITIVE_INFINITY }],
    ["a NaN change", { changePct24h: Number.NaN }],
    ["a zero multiplier", { unitMultiplier: 0 }],
    ["an unknown venue", { venue: "coinbase" }],
    ["an unknown kind", { kind: "option" }],
    ["an unknown window", { window: "rolling_1h" }],
    ["an unknown asset class", { assetClass: "bond" }],
    ["an empty base", { base: "" }],
    ["a fractional timestamp", { observedAt: 1.5 }],
  ])("refuses %s", (_label, patch) => {
    expect(tickerRowSchema.safeParse({ ...ROW, ...patch }).success).toBe(false);
  });

  it("refuses a field it does not know", () => {
    expect(tickerRowSchema.safeParse({ ...ROW, extra: 1 }).success).toBe(false);
  });
});

describe("venue answers", () => {
  it("answers with rows", () => {
    const answer = venueRows("okx", [{ ...ROW, venue: "okx" }], 5);
    expect(venueAnswerSchema.parse(answer)).toEqual({
      venue: "okx",
      status: "ok",
      rows: [{ ...ROW, venue: "okx" }],
      observedAt: 5,
    });
  });

  it("answers unavailable with a reason and keeps Retry-After", () => {
    const answer = venueUnavailable("bybit", "rate_limited", "HTTP 429", 7, 30);
    expect(venueAnswerSchema.parse(answer)).toEqual({
      venue: "bybit",
      status: "unavailable",
      reason: "rate_limited",
      detail: "HTTP 429",
      retryAfterSeconds: 30,
      observedAt: 7,
    });
  });

  it("omits Retry-After when the venue sent none", () => {
    const answer = venueUnavailable("binance-spot", "geo_blocked", "HTTP 451", 7);
    expect("retryAfterSeconds" in answer).toBe(false);
    expect(venueAnswerSchema.parse(answer).status).toBe("unavailable");
  });

  it("bounds the detail so a long provider message cannot ride along", () => {
    const answer = venueUnavailable("okx", "http", "x".repeat(500), 1);
    expect(answer.detail).toHaveLength(200);
  });

  it.each(["geo_blocked", "rate_limited", "timeout", "network", "http", "invalid"])(
    "knows the reason %s",
    (reason) => {
      expect(
        venueAnswerSchema.safeParse({
          venue: "lighter",
          status: "unavailable",
          reason,
          detail: "",
          observedAt: 1,
        }).success,
      ).toBe(true);
    },
  );

  it("refuses an unknown reason", () => {
    expect(
      venueAnswerSchema.safeParse({
        venue: "lighter",
        status: "unavailable",
        reason: "down",
        detail: "",
        observedAt: 1,
      }).success,
    ).toBe(false);
  });
});

describe("splitUnitMultiplier", () => {
  it.each([
    ["1000PEPE", "PEPE", 1000],
    ["10000LADYS", "LADYS", 10000],
    ["1000000MOG", "MOG", 1_000_000],
    ["100BONK", "BONK", 100],
    ["1MBABYDOGE", "BABYDOGE", 1_000_000],
    ["1INCH", "1INCH", 1],
    ["BTC", "BTC", 1],
    ["0G", "0G", 1],
    ["2Z", "2Z", 1],
    ["1000", "1000", 1],
    ["1M", "1M", 1],
  ])("reads %s as %s times %i", (input, base, unitMultiplier) => {
    expect(splitUnitMultiplier(input)).toEqual({ base, unitMultiplier });
  });
});
