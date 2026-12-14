/**
 * The spending words that carry numbers: amounts as rows say them, the day's
 * use and its meter, and a typed amount read the way main will check it.
 */

import { describe, expect, it } from "vitest";
import {
  AMOUNT_EMPTY,
  AMOUNT_NEGATIVE,
  AMOUNT_NOT_A_NUMBER,
  AMOUNT_SUB_CENT,
  AMOUNT_TOO_LARGE,
  formatUsd,
  limitFieldText,
  limitWord,
  readUsdAmount,
  reauthLine,
  reauthThrottled,
  USAGE_METER_CELLS,
  usageCells,
  usageLine,
} from "../spend-copy.js";

describe("amounts", () => {
  it("says whole dollars without cents and cents with two places", () => {
    expect(formatUsd(100)).toBe("$100");
    expect(formatUsd(1250)).toBe("$1,250");
    expect(formatUsd(99.5)).toBe("$99.50");
    expect(formatUsd(0)).toBe("$0");
  });

  it("says No limit for a limit that is off", () => {
    expect(limitWord(null)).toBe("No limit");
    expect(limitWord(500)).toBe("$500");
  });

  it("starts a field from the stored value", () => {
    expect(limitFieldText(null)).toBe("");
    expect(limitFieldText(100)).toBe("100");
    expect(limitFieldText(99.5)).toBe("99.50");
  });
});

describe("the day's use", () => {
  it("reads $320 of $500, or the use alone with no daily limit", () => {
    expect(usageLine({ usedLast24hUsd: 320, dailyUsd: 500 })).toBe("$320 of $500");
    expect(usageLine({ usedLast24hUsd: 320, dailyUsd: null })).toBe("$320, no daily limit");
  });

  it("lights the meter by share, at least one cell for any use, never past full", () => {
    expect(usageCells({ usedLast24hUsd: 0, dailyUsd: 500 })).toBe(0);
    expect(usageCells({ usedLast24hUsd: 250, dailyUsd: 500 })).toBe(USAGE_METER_CELLS / 2);
    expect(usageCells({ usedLast24hUsd: 0.5, dailyUsd: 500 })).toBe(1);
    expect(usageCells({ usedLast24hUsd: 900, dailyUsd: 500 })).toBe(USAGE_METER_CELLS);
    expect(usageCells({ usedLast24hUsd: 10, dailyUsd: 0 })).toBe(USAGE_METER_CELLS);
    expect(usageCells({ usedLast24hUsd: 10, dailyUsd: null })).toBe(0);
  });
});

describe("readUsdAmount", () => {
  it("reads dollars with or without the sign and the commas", () => {
    expect(readUsdAmount("250")).toEqual({ ok: true, value: 250 });
    expect(readUsdAmount(" $1,250.50 ")).toEqual({ ok: true, value: 1250.5 });
    expect(readUsdAmount("0")).toEqual({ ok: true, value: 0 });
    expect(readUsdAmount("1000000")).toEqual({ ok: true, value: 1_000_000 });
  });

  it("says why an amount is refused before main is asked", () => {
    expect(readUsdAmount("")).toEqual({ ok: false, message: AMOUNT_EMPTY });
    expect(readUsdAmount("  ")).toEqual({ ok: false, message: AMOUNT_EMPTY });
    expect(readUsdAmount("-5")).toEqual({ ok: false, message: AMOUNT_NEGATIVE });
    expect(readUsdAmount("ten")).toEqual({ ok: false, message: AMOUNT_NOT_A_NUMBER });
    expect(readUsdAmount("1e5")).toEqual({ ok: false, message: AMOUNT_NOT_A_NUMBER });
    expect(readUsdAmount("1000000.01")).toEqual({ ok: false, message: AMOUNT_TOO_LARGE });
    expect(readUsdAmount("9.999")).toEqual({ ok: false, message: AMOUNT_SUB_CENT });
  });
});

describe("the re-auth words", () => {
  it("says what the change does, and the touch only where it is offered", () => {
    expect(reauthLine("limits", null)).toBe(
      "This lets Vex spend more on its own without asking you. Enter your master password to confirm.",
    );
    expect(reauthLine("resume", "Touch ID")).toBe(
      "Resuming lets Vex spend on its own again, within your limits. Enter your master password, or use Touch ID to confirm resuming.",
    );
    expect(reauthLine("limits", "Windows Hello")).toBe(
      "This lets Vex spend more on its own without asking you. Enter your master password, or use Windows Hello to confirm the new limits.",
    );
  });

  it("says the throttle's wait", () => {
    expect(reauthThrottled(4200)).toBe("Too many tries. Try again in 5 seconds.");
    expect(reauthThrottled(90_000)).toBe("Too many tries. Try again in 90 seconds.");
    expect(reauthThrottled(400)).toBe("Too many tries. Try again in 1 second.");
  });
});
