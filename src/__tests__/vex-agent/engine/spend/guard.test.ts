/**
 * The spending-limits guard's decisions (contract `vex-app/docs/SPEND_LIMITS.md`,
 * rules 1 to 5 and 7), against an in-memory stand-in for the two repos.
 *
 * The stand-in models the one property the real admission relies on: every
 * admission runs inside ONE lock, so the read of the limits, the 24-hour sum
 * and the reservation are a single step. What Postgres itself does with the
 * advisory lock is proved against a real database in
 * `src/__tests__/integration/migrations/193-spend-limits.int.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SpendLimitsRow } from "@vex-agent/db/repos/spend-limits.js";
import type { ReserveSpendInput, SpendAdmissionTx } from "@vex-agent/db/repos/spend-ledger.js";

interface LedgerRow {
  id: string;
  usd: number;
  status: "reserved" | "committed" | "released";
  expired: boolean;
  input: ReserveSpendInput;
}

const state = {
  limits: { perTradeUsd: 100, dailyUsd: 500, paused: false, confirmedAt: null, revision: 1, updatedAt: "2026-12-14T00:00:00.000Z" } as SpendLimitsRow,
  ledger: [] as LedgerRow[],
  readThrows: false,
  ledgerThrows: false,
  calls: [] as string[],
};

let lockTail: Promise<void> = Promise.resolve();
let nextId = 1;

function used(): number {
  return state.ledger
    .filter((row) => row.status === "committed" || (row.status === "reserved" && !row.expired))
    .reduce((sum, row) => sum + row.usd, 0);
}

vi.mock("@vex-agent/db/repos/spend-limits.js", () => ({
  readSpendLimits: async () => {
    state.calls.push("readSpendLimits");
    if (state.readThrows) throw new Error("database unavailable");
    return state.limits;
  },
  readSpendLimitsWith: async () => {
    state.calls.push("readSpendLimitsWith");
    if (state.readThrows) throw new Error("database unavailable");
    return state.limits;
  },
  usedLast24hUsd: async () => used(),
}));

vi.mock("@vex-agent/db/repos/spend-ledger.js", () => ({
  withSpendAdmissionLock: async <T>(
    readLimits: (exec: unknown) => Promise<SpendLimitsRow>,
    fn: (tx: SpendAdmissionTx) => Promise<T>,
  ): Promise<T> => {
    // One admission at a time, exactly like the transaction-scoped lock.
    const previous = lockTail;
    let release: () => void = () => undefined;
    lockTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      const tx: SpendAdmissionTx = {
        readLimits: () => readLimits(null),
        expireOpenReservations: async () => {
          state.calls.push("expire");
          let n = 0;
          for (const row of state.ledger) {
            if (row.status === "reserved" && row.expired) {
              row.status = "released";
              n += 1;
            }
          }
          return n;
        },
        usedLast24hUsd: async () => {
          state.calls.push("sum");
          if (state.ledgerThrows) throw new Error("ledger unavailable");
          // Yield, so a racing admission would interleave here if the lock did not hold.
          await new Promise((resolve) => setTimeout(resolve, 5));
          return used();
        },
        reserve: async (input: ReserveSpendInput) => {
          state.calls.push("reserve");
          const id = `00000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`;
          state.ledger.push({ id, usd: input.usd, status: "reserved", expired: false, input });
          return id;
        },
      };
      return await fn(tx);
    } finally {
      release();
    }
  },
  settleSpendReservation: async (id: string, outcome: "committed" | "released") => {
    state.calls.push(`settle:${outcome}`);
    const row = state.ledger.find((r) => r.id === id && r.status === "reserved");
    if (row === undefined) return false;
    row.status = outcome;
    return true;
  },
}));

const spend = await import("@vex-agent/engine/spend/index.js");

const actor = { sessionId: "session-1", missionRunId: null, projectId: null };

function ask(usd: number | null, overrides: Partial<Parameters<typeof spend.admitAutonomousSpend>[0]> = {}) {
  return spend.admitAutonomousSpend({
    actor,
    permission: "full",
    approved: false,
    toolName: "kyberswap.swap.execute",
    actionKind: "user_wallet_broadcast",
    riskReducing: false,
    usd,
    ...overrides,
  });
}

beforeEach(() => {
  state.limits = { perTradeUsd: 100, dailyUsd: 500, paused: false, confirmedAt: null, revision: 1, updatedAt: "2026-12-14T00:00:00.000Z" };
  state.ledger = [];
  state.readThrows = false;
  state.ledgerThrows = false;
  state.calls = [];
  nextId = 1;
});

describe("admission", () => {
  it("admits an action under both limits and reserves its dollars", async () => {
    const decision = await ask(40);
    expect(decision.kind).toBe("allow");
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger[0]?.usd).toBe(40);
    expect(state.ledger[0]?.status).toBe("reserved");
    expect(state.ledger[0]?.input.actor).toEqual(actor);
  });

  it("asks when one action is over the per-trade limit, with a plain sentence", async () => {
    const decision = await ask(240);
    expect(decision).toMatchObject({ kind: "ask", reason: "per_trade", limitUsd: 100, usd: 240 });
    if (decision.kind !== "ask") throw new Error("expected ask");
    expect(decision.sentence).toBe(
      "This is $240, over your $100 per-trade limit, so it is waiting for your approval.",
    );
    expect(state.ledger).toHaveLength(0);
  });

  it("asks when the action is over what is left of the daily limit", async () => {
    state.ledger.push({ id: "a", usd: 420, status: "committed", expired: false, input: { actor, toolName: "t", actionKind: "k", usd: 420 } });
    const decision = await ask(90);
    expect(decision).toMatchObject({ kind: "ask", reason: "daily", limitUsd: 500, usedUsd: 420, usd: 90 });
    if (decision.kind !== "ask") throw new Error("expected ask");
    expect(decision.sentence).toBe(
      "This is $90, over what is left of your $500 daily limit ($80), so it is waiting for your approval.",
    );
  });

  it("admits an action exactly at the per-trade limit and exactly filling the daily limit", async () => {
    state.ledger.push({ id: "a", usd: 400, status: "committed", expired: false, input: { actor, toolName: "t", actionKind: "k", usd: 400 } });
    expect((await ask(100)).kind).toBe("allow");
    // The day is now exactly full: one more cent asks.
    const next = await ask(0.01);
    expect(next).toMatchObject({ kind: "ask", reason: "daily" });
  });

  it("rounds an estimate UP to the cent, never down", async () => {
    expect((await ask(100.001)).kind).toBe("ask");
    expect((await ask(99.991)).kind).toBe("allow");
    expect(state.ledger[0]?.usd).toBe(100);
  });

  it("with both limits off and not paused, covers nothing and reserves nothing", async () => {
    state.limits = { ...state.limits, perTradeUsd: null, dailyUsd: null };
    expect(await ask(1_000_000)).toEqual({ kind: "not_covered" });
    expect(await ask(null)).toEqual({ kind: "not_covered" });
    expect(state.ledger).toHaveLength(0);
  });

  it("one limit off leaves the other in force", async () => {
    state.limits = { ...state.limits, perTradeUsd: null };
    expect((await ask(450)).kind).toBe("allow");
    expect(await ask(60)).toMatchObject({ kind: "ask", reason: "daily" });
    state.limits = { ...state.limits, perTradeUsd: 100, dailyUsd: null };
    expect(await ask(101)).toMatchObject({ kind: "ask", reason: "per_trade" });
  });

  it("while paused, every covered action asks, however small", async () => {
    state.limits = { ...state.limits, paused: true };
    const decision = await ask(1);
    expect(decision).toMatchObject({ kind: "ask", reason: "paused" });
    if (decision.kind !== "ask") throw new Error("expected ask");
    expect(decision.sentence).toBe("Pause all is on, so this waits for your approval.");
    // Paused with both limits off still asks: Pause all is its own switch.
    state.limits = { ...state.limits, perTradeUsd: null, dailyUsd: null, paused: true };
    expect(await ask(1)).toMatchObject({ kind: "ask", reason: "paused" });
  });
});

describe("pricing", () => {
  it("an unpriced action asks when a limit is on", async () => {
    const decision = await ask(null);
    expect(decision).toMatchObject({ kind: "ask", reason: "unpriced", usd: null });
    if (decision.kind !== "ask") throw new Error("expected ask");
    expect(decision.sentence).toBe(
      "Vex could not price this action before running it, so it waits for your approval.",
    );
  });

  it("an unpriced action is allowed through, untouched, when limits are off", async () => {
    state.limits = { ...state.limits, perTradeUsd: null, dailyUsd: null };
    expect(await ask(null)).toEqual({ kind: "not_covered" });
  });

  it("a negative or non-finite estimate is treated as unpriced", async () => {
    expect(await ask(-5)).toMatchObject({ kind: "ask", reason: "unpriced" });
    expect(await ask(Number.NaN)).toMatchObject({ kind: "ask", reason: "unpriced" });
    expect(await ask(Number.POSITIVE_INFINITY)).toMatchObject({ kind: "ask", reason: "unpriced" });
  });

  it("the lazy form never prices when limits are off", async () => {
    state.limits = { ...state.limits, perTradeUsd: null, dailyUsd: null };
    const assess = vi.fn(async () => ({ usd: 50 }));
    const decision = await spend.admitAutonomousSpendPriced({
      actor, permission: "full", approved: false, toolName: "t", actionKind: "k", riskReducing: false, assess,
    });
    expect(decision).toEqual({ kind: "not_covered" });
    expect(assess).not.toHaveBeenCalled();
  });

  it("the lazy form treats a pricing throw as unpriced, and a risk-reducing finding as not covered", async () => {
    const thrown = await spend.admitAutonomousSpendPriced({
      actor, permission: "full", approved: false, toolName: "t", actionKind: "k", riskReducing: false,
      assess: async () => {
        throw new Error("price feed down");
      },
    });
    expect(thrown).toMatchObject({ kind: "ask", reason: "unpriced" });
    const reducing = await spend.admitAutonomousSpendPriced({
      actor, permission: "full", approved: false, toolName: "t", actionKind: "k", riskReducing: false,
      assess: async () => ({ usd: 9_999, riskReducing: true }),
    });
    expect(reducing).toEqual({ kind: "not_covered" });
  });
});

describe("scope", () => {
  it("Restricted is never covered and reads nothing", async () => {
    expect(await ask(10_000, { permission: "restricted" })).toEqual({ kind: "not_covered" });
    expect(state.calls).toEqual([]);
  });

  it("a resume from an approved card is never counted twice", async () => {
    expect(await ask(10_000, { approved: true })).toEqual({ kind: "not_covered" });
    expect(state.calls).toEqual([]);
  });

  it("a risk-reducing action is exempt, even while paused", async () => {
    state.limits = { ...state.limits, paused: true };
    expect(await ask(10_000, { riskReducing: true })).toEqual({ kind: "not_covered" });
    expect(state.ledger).toHaveLength(0);
  });
});

describe("behaviour", () => {
  it("two concurrent admissions cannot both squeeze under the daily limit", async () => {
    state.limits = { ...state.limits, perTradeUsd: null };
    const [a, b] = await Promise.all([ask(300), ask(300)]);
    const kinds = [a.kind, b.kind].sort();
    expect(kinds).toEqual(["allow", "ask"]);
    expect(used()).toBe(300);
  });

  it("expires stranded reservations before summing", async () => {
    state.ledger.push({ id: "old", usd: 480, status: "reserved", expired: true, input: { actor, toolName: "t", actionKind: "k", usd: 480 } });
    const decision = await ask(90);
    expect(decision.kind).toBe("allow");
    expect(state.ledger.find((row) => row.id === "old")?.status).toBe("released");
    expect(state.calls.indexOf("expire")).toBeLessThan(state.calls.indexOf("sum"));
  });

  it("an open reservation counts until it expires", async () => {
    state.ledger.push({ id: "open", usd: 480, status: "reserved", expired: false, input: { actor, toolName: "t", actionKind: "k", usd: 480 } });
    expect(await ask(90)).toMatchObject({ kind: "ask", reason: "daily" });
  });

  it("settling releases on failure and commits on success, exactly once", async () => {
    const first = await ask(60);
    const second = await ask(70);
    if (first.kind !== "allow" || second.kind !== "allow") throw new Error("expected allow");
    await spend.settleSpend(first.reservationId, "released");
    await spend.settleSpend(second.reservationId, "committed");
    await spend.settleSpend(second.reservationId, "released");
    expect(state.ledger.map((row) => row.status)).toEqual(["released", "committed"]);
    expect(used()).toBe(70);
  });

  it("fails closed to a card when the limits cannot be read", async () => {
    state.readThrows = true;
    const decision = await ask(1);
    expect(decision).toMatchObject({ kind: "ask", reason: "unreadable" });
    if (decision.kind !== "ask") throw new Error("expected ask");
    expect(decision.sentence).toBe("Vex could not read your spending limits, so this waits for your approval.");
    const lazy = await spend.admitAutonomousSpendPriced({
      actor, permission: "full", approved: false, toolName: "t", actionKind: "k", riskReducing: false,
      assess: async () => ({ usd: 1 }),
    });
    expect(lazy).toMatchObject({ kind: "ask", reason: "unreadable" });
  });

  it("fails closed to a card when the ledger cannot be read", async () => {
    state.ledgerThrows = true;
    expect(await ask(1)).toMatchObject({ kind: "ask", reason: "unreadable" });
    expect(state.ledger).toHaveLength(0);
  });

  it("settleSpend never throws, so it is safe in a finally", async () => {
    await expect(spend.settleSpend("not-a-reservation", "committed")).resolves.toBeUndefined();
  });
});
