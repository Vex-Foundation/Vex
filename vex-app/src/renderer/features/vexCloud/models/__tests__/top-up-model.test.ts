/**
 * Quick top-up's presets and the balance card's Spendable now, as pure
 * figures: a preset only ever yields amount TEXT, read afterwards exactly as
 * a typed amount; the steps are Cloud's ($5, $10, $25 at a $5 minimum, VEX
 * rounded up to a 100 VEX step); no minimum, no steps; Spendable now is
 * Available plus the deposit credit not final yet.
 */

import { describe, expect, it } from "vitest";
import { parseRateX18 } from "@shared/vex-cloud-money.js";
import { amountSteps, plainVex, presetOf, presetText, spendableNow, stepLabel, STEP_ROUND_WEI, utcHm } from "../top-up-model.js";

const E18 = 10n ** 18n;
// 1 VEX = $0.001: 10^15 wei per micro-USD.
const RATE = parseRateX18("1000000000000000");

function amount(wei: bigint, usd: string | null) {
  return { wei: wei.toString(), decimals: 18 as const, symbol: "VEX" as const, usdMicroEstimate: usd };
}

function balances(available: bigint, provisional: bigint, usd: [string | null, string | null]) {
  return {
    balances: {
      available: amount(available, usd[0]),
      provisional: amount(provisional, usd[1]),
      reserved: amount(0n, "0"),
      pendingWithdrawal: amount(0n, "0"),
      claimable: amount(0n, "0"),
      cashbackPending: null,
    },
  };
}

describe("amountSteps", () => {
  it("is one, two and five times the minimum, in VEX at the rate", () => {
    expect(amountSteps(5_000_000n, RATE)).toEqual([
      { usdMicro: 5_000_000n, wei: 5_000n * E18 },
      { usdMicro: 10_000_000n, wei: 10_000n * E18 },
      { usdMicro: 25_000_000n, wei: 25_000n * E18 },
    ]);
  });

  it("rounds each step's VEX UP to 100 VEX, so a step never falls under the minimum", () => {
    // 1 VEX = $0.000343: $5 is 14,577.26 VEX, shown as 14,600.
    const rate = parseRateX18("2915451895043731.778425655976676");
    const [first] = amountSteps(5_000_000n, rate);
    expect(first?.wei).toBe(14_600n * E18);
    expect((first?.wei ?? 0n) % STEP_ROUND_WEI).toBe(0n);
  });

  it("offers no steps without a minimum, and steps with no VEX without a rate", () => {
    expect(amountSteps(null, RATE)).toEqual([]);
    expect(amountSteps(0n, RATE)).toEqual([]);
    expect(amountSteps(5_000_000n, null).map((step) => step.wei)).toEqual([null, null, null]);
  });

  it("labels a whole-dollar step without cents", () => {
    expect(stepLabel(5_000_000n)).toBe("$5");
    expect(stepLabel(7_500_000n)).toBe("$7.50");
  });
});

describe("presets fill only the amount text", () => {
  const steps = amountSteps(5_000_000n, RATE);

  it("a step fills its plain VEX, Max fills what the wallet holds, Other fills nothing", () => {
    expect(presetText("step1", steps, 9_000n * E18)).toBe("5000");
    expect(presetText("step3", steps, 9_000n * E18)).toBe("25000");
    expect(presetText("max", steps, 9_000n * E18 + 5n * 10n ** 17n)).toBe("9000.5");
    expect(presetText("other", steps, 9_000n * E18)).toBeNull();
  });

  it("Max has nothing to fill for an empty or unread wallet", () => {
    expect(presetText("max", steps, 0n)).toBeNull();
    expect(presetText("max", steps, null)).toBeNull();
  });

  it("the typed text shows which preset it equals, and any other text none", () => {
    expect(presetOf("10000", steps, 9_000n * E18)).toBe("step2");
    expect(presetOf(" 9000 ", steps, 9_000n * E18)).toBe("max");
    expect(presetOf("1234", steps, 9_000n * E18)).toBeNull();
    expect(presetOf("", steps, 9_000n * E18)).toBeNull();
  });

  it("plainVex keeps every digit and drops the grouping", () => {
    expect(plainVex(1_234_567n * E18 + 1n)).toBe("1234567.000000000000000001");
  });
});

describe("spendableNow", () => {
  it("is Available plus the deposit credit not final yet, with the sum of their estimates", () => {
    expect(spendableNow(balances(20_000n * E18, 1_000n * E18, ["20000000", "1000000"]), RATE)).toEqual({
      wei: 21_000n * E18,
      usdMicro: 21_000_000n,
    });
  });

  it("values the sum at the rate, rounded down, when an estimate is missing", () => {
    expect(spendableNow(balances(1n * E18, 1n, [null, "0"]), RATE)).toEqual({ wei: E18 + 1n, usdMicro: 1_000n });
  });

  it("has no dollar value without an estimate or a rate", () => {
    expect(spendableNow(balances(1n * E18, 0n, [null, null]), null)).toEqual({ wei: E18, usdMicro: null });
  });
});

describe("utcHm", () => {
  it("reads an ISO time as its UTC clock, and nothing for a bad one", () => {
    expect(utcHm("2026-10-21T12:34:56.000Z")).toBe("12:34");
    expect(utcHm("not a time")).toBeNull();
  });
});
