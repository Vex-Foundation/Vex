/** Where a mission can go on, what it leaves behind, and the note about it. */

import { describe, expect, it } from "vitest";
import type { UsedTool } from "@vex-agent/db/repos/mission-handover-facts.js";
import { leftBehind } from "../leftovers.js";
import { progressNote, span } from "../progress.js";
import { venuesOf } from "../venues.js";
import { facts } from "./facts.js";

const tool = (toolId: string, over: Partial<UsedTool> = {}): UsedTool => ({ toolId, chainId: null, chain: null, environment: null, ...over });

describe("venues", () => {
  it.each([
    ["1", true], ["8453", true], ["42161", true], ["10", true], ["137", true], ["56", true], ["4663", true], ["43114", false],
  ])("a swap on chain %s goes on: %s", (chainId, goes) => {
    for (const name of ["uniswap.swap.execute", "kyberswap.swap.execute"]) {
      const venues = venuesOf(facts({}, { used: [tool(name, { chainId })] }));
      expect(venues.ids).toEqual(goes ? ["uniswap-v3"] : []);
      expect(venues.impossible).toBe(!goes);
    }
  });

  it("names the pools of a Solana swap", () => {
    expect(venuesOf(facts({}, { used: [tool("solana.swap.execute")] })).ids).toEqual(["raydium-amm", "raydium-clmm", "raydium-cpmm", "orca-whirlpool"]);
  });

  it("tells Lighter from Lighter on Robinhood Chain by its orders", () => {
    const used = [tool("lighter.order.create")];
    expect(venuesOf(facts({}, { used, usedLighter: [{ environment: "core", spot: false }, { environment: "core", spot: true }] }))).toMatchObject({
      ids: ["lighter", "lighter-spot"], impossible: false,
    });
    expect(venuesOf(facts({}, { used, usedLighter: [{ environment: "rhc", spot: false }] }))).toMatchObject({
      ids: [], cannotGoOn: ["Lighter on Robinhood Chain"], impossible: true,
    });
  });

  it.each(["pendle.pt.buy", "morpho.vault.deposit", "solana.lend.deposit", "solana.predict.buy", "khalani.bridge.execute", "relay.bridge", "virtuals.buy", "pools.launch", "launchpads.create"])(
    "%s alone cannot move, with a swap it can",
    (name) => {
      expect(venuesOf(facts({}, { used: [tool(name)] })).impossible).toBe(true);
      const mixed = venuesOf(facts({}, { used: [tool(name), tool("uniswap.swap.execute", { chainId: "1" })] }));
      expect(mixed).toMatchObject({ ids: ["uniswap-v3"], impossible: false });
      expect(mixed.cannotGoOn).toHaveLength(1);
    },
  );

  it("does not refuse on what it does not know", () => {
    expect(venuesOf(facts({}, { used: [tool("pendle.pt.buy"), tool("something.new")] })).impossible).toBe(false);
    expect(venuesOf(facts({}, { used: [tool("uniswap.swap.execute")] }))).toMatchObject({ ids: [], cannotGoOn: [], impossible: false });
  });

  it("goes by the contract when nothing was used", () => {
    expect(venuesOf(facts({ allowedProtocols: ["Pendle", "morpho"] }, { used: [] })).impossible).toBe(true);
    expect(venuesOf(facts({ allowedProtocols: ["pendle", "uniswap"] }, { used: [] }))).toMatchObject({ ids: [], cannotGoOn: ["Pendle"], impossible: false });
    expect(venuesOf(facts({ allowedProtocols: [] }, { used: [] })).impossible).toBe(false);
  });
});

describe("what stays behind", () => {
  it("names each open thing", () => {
    expect(
      leftBehind(
        facts({}, {
          orders: [
            { environment: "core", symbol: "ETH", side: "sell", amount: "0.1", price: "2000", trigger: null },
            { environment: "rhc", symbol: null, side: "buy", amount: null, price: "1", trigger: "2" },
          ],
          pairs: [{ environment: "core", symbol: "BTC" }],
          positions: [{ environment: "core", symbol: "ETH", size: "-0.5" }],
          positionsUnread: true,
          otherPositions: [{ namespace: "pendle", type: "yield_token", chain: "base" }],
          done: [{ kind: "lend", protocol: "morpho", count: 2 }, { kind: "swap", protocol: "uniswap", count: 1 }],
          bought: ["ETH", "PEPE"],
        }),
      ),
    ).toEqual([
      "Open position: ETH, size -0.5, on Lighter.",
      "Vex has not read all your Lighter positions. Look on Lighter for open ones.",
      "Open order: sell 0.1 ETH at 2000, on Lighter.",
      "Open stop order: buy an unknown amount of an unnamed market, starts at 2, on Lighter on Robinhood Chain.",
      "Open stop loss and take profit: BTC, on Lighter.",
      "Open yield token: Pendle, on base.",
      "Loans and deposits on Morpho, if they are still open.",
      "Tokens it bought and still holds in your wallet here: ETH, PEPE.",
    ]);
  });

  it("says how much more there is, and keeps every line short", () => {
    const orders = Array.from({ length: 80 }, (_, n) => ({ environment: "core" as const, symbol: "X".repeat(300), side: "sell", amount: String(n), price: null, trigger: null }));
    const lines = leftBehind(facts({}, { orders }));
    expect(lines).toHaveLength(50);
    expect(lines[49]).toBe("And 31 more. Look in Vex for all of them.");
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(200);
  });
});

describe("the note", () => {
  const base = { money: { startUsd: 100, nowUsd: 1_110.5 }, endsAt: new Date("2026-12-29T12:00:00.000Z"), staysBehind: ["Open order: sell 0.1 ETH."], now: new Date("2026-12-28T12:00:00.000Z") };
  const swap = { kind: "swap", protocol: "uniswap", at: new Date("2026-12-28T10:00:00.000Z"), amountIn: "10", symbolIn: "USDC", amountOut: "0.004", symbolOut: "ETH" };

  it("says how far it came", () => {
    const note = progressNote({ ...base, facts: facts({}, { done: [{ kind: "swap", protocol: "uniswap", count: 3 }], recent: [swap], failed: 1 }) });
    expect(note.split("\n")).toEqual([
      "This mission ran in Vex Desktop for 1 day and 1 hour, until December 28, 2026, 11:00 UTC.",
      "It was to end on December 29, 2026, 12:00 UTC, so 1 day and 1 hour were left.",
      "Its wallets held about $100.00 at the start. This is an estimate.",
      "Its wallets hold about $1,110.50 now. This is an estimate.",
      "It was to stop when:",
      "* Down 5%",
      "Finished so far:",
      "* 3 swap on uniswap",
      "1 failed.",
      "The latest:",
      "* December 28, 2026, 10:00 UTC: swap, 10 USDC for 0.004 ETH, on uniswap",
      "Still open in Vex Desktop:",
      "* Open order: sell 0.1 ETH.",
    ]);
  });

  it("leaves out a line that looks like a key, and stays within its size", () => {
    const secret = `0x${"ab".repeat(32)}`;
    const note = progressNote({ ...base, facts: facts({ stopConditionsJson: [`Use ${secret}`, ...Array.from({ length: 200 }, (_, n) => `Rule ${n} ${"a ".repeat(30)}`)] }) });
    expect(note).not.toContain(secret);
    expect(note.length).toBeLessThanOrEqual(4_000);
    expect(note).toContain("More did not fit here.");
  });

  it("writes a time in two parts at most", () => {
    expect([30_000, 3_600_000, 90_061_000].map(span)).toEqual(["1 minute", "1 hour", "1 day and 1 hour"]);
  });
});
