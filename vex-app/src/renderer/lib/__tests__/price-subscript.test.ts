/**
 * Tiny prices: the run of zeros becomes its count as a subscript, four
 * significant digits kept, the full value beside it.
 */

import { describe, expect, it } from "vitest";
import { priceParts, SUBSCRIPT_BELOW } from "../price-subscript.js";

describe("priceParts", () => {
  it("writes a sub-0.0001 price with the zero count as a subscript", () => {
    expect(priceParts(0.00000004428)).toEqual({ text: "$0.0₇4428", full: "$0.00000004428", subscript: true });
    expect(priceParts(0.00001842).text).toBe("$0.0₄1842");
  });

  it("keeps four significant digits, trimming trailing zeros", () => {
    expect(priceParts(0.0000012345678).text).toBe("$0.0₅1235");
    expect(priceParts(0.00000005).text).toBe("$0.0₇5");
  });

  it("counts a run of ten or more zeros in two subscript digits", () => {
    expect(priceParts(1.5e-13).text).toBe("$0.0₁₂15");
  });

  it("hands 0.0001 and up to the shared formatter", () => {
    expect(SUBSCRIPT_BELOW).toBe(0.0001);
    expect(priceParts(0.0001).text).toBe("$0.0001000");
    expect(priceParts(0.382).text).toBe("$0.3820");
    expect(priceParts(96412.5)).toEqual({ text: "$96412.50", full: "$96,412.5", subscript: false });
  });

  it("does not subscript a value that rounds up to 0.0001", () => {
    expect(priceParts(0.000099996).text).toBe("$0.0001000");
  });

  it("writes a very large price whole", () => {
    expect(priceParts(1_234_567_890.12)).toEqual({ text: "$1234567890.12", full: "$1,234,567,890.12", subscript: false });
  });

  it("answers zero, negatives and the missing", () => {
    expect(priceParts(0)).toEqual({ text: "$0.00", full: "$0", subscript: false });
    expect(priceParts(-0.00000004428)).toEqual({ text: "-$0.0₇4428", full: "-$0.00000004428", subscript: true });
    expect(priceParts(-2.5).text).toBe("-$2.50");
    expect(priceParts(null)).toEqual({ text: "-", full: "-", subscript: false });
    expect(priceParts(Number.NaN)).toEqual({ text: "-", full: "-", subscript: false });
  });

  it("takes a quote asset in place of the dollar", () => {
    expect(priceParts(0.0000036, { suffix: " USDC" })).toEqual({ text: "0.0₅36 USDC", full: "0.0000036 USDC", subscript: true });
  });
});
