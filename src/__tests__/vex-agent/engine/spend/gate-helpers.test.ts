/**
 * The wiring helpers every Full-access gate uses: who is covered, the ask
 * result's shape, and settlement that never leaks a reservation.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SpendDecision } from "@vex-agent/engine/spend/index.js";

const settled: Array<{ id: string; outcome: string }> = [];
let nextDecision: SpendDecision = { kind: "not_covered" };
const admitted: unknown[] = [];

vi.mock("@vex-agent/engine/spend/index.js", () => ({
  admitAutonomousSpendPriced: async (ask: unknown) => {
    admitted.push(ask);
    return nextDecision;
  },
  settleSpend: async (id: string, outcome: string) => {
    settled.push({ id, outcome });
  },
}));

const gate = await import("@vex-agent/engine/spend/gate.js");

const full = { sessionId: "s-1", sessionPermission: "full" as const, approved: false, missionRunId: "run-1", studioProjectId: null };

beforeEach(() => {
  settled.length = 0;
  admitted.length = 0;
  nextDecision = { kind: "not_covered" };
});

describe("who is covered", () => {
  it("only an unapproved Full-access dispatch", () => {
    expect(gate.isAutonomousFullAccessDispatch(full)).toBe(true);
    expect(gate.isAutonomousFullAccessDispatch({ ...full, approved: true })).toBe(false);
    expect(gate.isAutonomousFullAccessDispatch({ ...full, sessionPermission: "restricted" })).toBe(false);
  });

  it("names the session, the mission run and the Studio project", () => {
    expect(gate.spendActorOf(full)).toEqual({ sessionId: "s-1", missionRunId: "run-1", projectId: null });
    expect(gate.spendActorOf({ ...full, sessionId: null, missionRunId: null, studioProjectId: "p-9" }))
      .toEqual({ sessionId: "project:p-9", missionRunId: null, projectId: "p-9" });
  });

  it("passes the dispatch's permission and approval through to the guard", async () => {
    await gate.gateAutonomousSpend({ ...full, approved: true }, {
      toolName: "t", actionKind: "k", riskReducing: true, assess: async () => ({ usd: 1 }),
    });
    expect(admitted[0]).toMatchObject({ permission: "full", approved: true, riskReducing: true, toolName: "t" });
  });
});

describe("the ask result", () => {
  it("is Restricted's pendingApproval shape, led by the sentence, with the gate's own card fields", () => {
    const result = gate.spendAskResult(
      { kind: "ask", reason: "per_trade", limitUsd: 100, usedUsd: null, usd: 240, sentence: "This is $240, over your $100 per-trade limit, so it is waiting for your approval." },
      { actionKind: "user_wallet_broadcast" },
    );
    expect(result.success).toBe(false);
    expect(result.pendingApproval).toBe(true);
    expect(result.actionKind).toBe("user_wallet_broadcast");
    expect(result.output.startsWith("This is $240, over your $100 per-trade limit")).toBe(true);
    expect(result.output).not.toMatch(/per_trade|unreadable|unpriced/);
  });
});

describe("settlement", () => {
  it("commits a success, and a failure that left a hash on chain", () => {
    expect(gate.spendOutcomeOf({ success: true, output: "ok" })).toBe("committed");
    expect(gate.spendOutcomeOf({ success: false, output: "pending", data: { txHash: "0xabc" } })).toBe("committed");
    expect(gate.spendOutcomeOf({ success: false, output: "reverted", data: { _explorerRefs: [{ chain: "base", txRef: "0x1" }] } })).toBe("committed");
  });

  it("COMMITS a failure that proves nothing: the default counts (review C2)", () => {
    expect(gate.spendOutcomeOf({ success: false, output: "refused" })).toBe("committed");
    expect(gate.spendOutcomeOf({ success: false, output: "refused", data: { txHash: "" } })).toBe("committed");
    expect(gate.spendOutcomeOf({ success: false, output: "x", data: { status: "pending" } })).toBe("committed");
  });

  it("finds a hash in depositTxHash and in any leg", () => {
    expect(gate.spendOutcomeOf({ success: false, output: "x", data: { status: "not_attempted", depositTxHash: "0xd" } })).toBe("committed");
    expect(gate.spendOutcomeOf({
      success: false,
      output: "x",
      data: { status: "not_attempted", legs: [{ role: "approval", txHash: "0xa" }, { role: "deposit", txHash: null }] },
    })).toBe("committed");
  });

  it("releases only on proof nothing was signed", () => {
    expect(gate.spendOutcomeOf({ success: false, output: "card", pendingApproval: true })).toBe("released");
    expect(gate.spendOutcomeOf({ success: false, output: "x", data: { status: "not_attempted" } })).toBe("released");
    expect(gate.spendOutcomeOf({ success: false, output: "x", data: { status: "rejected_before_broadcast" } })).toBe("released");
    expect(gate.spendOutcomeOf({ success: true, output: "would sign", data: { simulateOnly: true } }, { handlerSimulation: true })).toBe("released");
    // A not-broadcast status on a SUCCESS is not a refusal, and a claimed
    // simulation the caller did not run proves nothing.
    expect(gate.spendOutcomeOf({ success: true, output: "x", data: { status: "not_attempted" } })).toBe("committed");
    expect(gate.spendOutcomeOf({ success: true, output: "x", data: { simulateOnly: true } })).toBe("committed");
  });

  it("finds a hash anywhere in the result, so a not-broadcast status beside it still counts", () => {
    const refused = (data: Record<string, unknown>) => gate.spendOutcomeOf({ success: false, output: "x", data });
    expect(refused({ status: "rejected_before_broadcast", results: [{ signature: "5sig" }] })).toBe("committed");
    expect(refused({ status: "not_attempted", inTxHashes: ["0xin"] })).toBe("committed");
    expect(refused({ status: "not_attempted", route: { steps: [{ detail: { txHash: "0xdeep" } }] } })).toBe("committed");
    // Empty strings are no evidence; a plain refusal still releases.
    expect(refused({ status: "not_attempted", results: [{ signature: "" }], inTxHashes: [""] })).toBe("released");
  });

  it("a result too deep or too large to read whole counts, never releases", () => {
    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 20; i += 1) deep = { next: deep };
    expect(gate.spendOutcomeOf({ success: false, output: "x", data: { status: "not_attempted", deep } })).toBe("committed");
    const wide = Array.from({ length: 3_000 }, () => ({ n: 1 }));
    expect(gate.spendOutcomeOf({ success: false, output: "x", data: { status: "not_attempted", wide } })).toBe("committed");
  });

  it("settles a reservation from the result, and COMMITS when the action throws (review I1)", async () => {
    await gate.runWithSpendReservation("r-1", async () => ({ success: true, output: "ok" }));
    await gate.runWithSpendReservation("r-2", async () => ({ success: false, output: "no", data: { status: "not_attempted" } }));
    await expect(gate.runWithSpendReservation("r-3", async () => {
      throw new Error("aborted during the post-deposit poll");
    })).rejects.toThrow("aborted");
    await gate.runWithSpendReservation("r-4", async () => ({ success: true, output: "sim" }), { handlerSimulation: true });
    expect(settled).toEqual([
      { id: "r-1", outcome: "committed" },
      { id: "r-2", outcome: "released" },
      { id: "r-3", outcome: "committed" },
      { id: "r-4", outcome: "released" },
    ]);
  });

  it("runs untouched with no reservation", async () => {
    const result = await gate.runWithSpendReservation(null, async () => ({ success: true, output: "ok" }));
    expect(result.output).toBe("ok");
    expect(settled).toEqual([]);
  });

  it("settles what a handler put in the slot: success and throw both commit, a card releases", async () => {
    nextDecision = { kind: "allow", reservationId: "slot-1" };
    await gate.runWithSpendSlot(async (slot) => {
      await gate.gateIntoSlot(full, slot, { toolName: "t", actionKind: "k", riskReducing: false, assess: async () => ({ usd: 5 }) });
      return { success: true, output: "sent" };
    });
    nextDecision = { kind: "allow", reservationId: "slot-2" };
    await expect(gate.runWithSpendSlot(async (slot) => {
      await gate.gateIntoSlot(full, slot, { toolName: "t", actionKind: "k", riskReducing: false, assess: async () => ({ usd: 5 }) });
      throw new Error("signer crashed");
    })).rejects.toThrow("signer crashed");
    nextDecision = { kind: "allow", reservationId: "slot-3" };
    await gate.runWithSpendSlot(async (slot) => {
      await gate.gateIntoSlot(full, slot, { toolName: "t", actionKind: "k", riskReducing: false, assess: async () => ({ usd: 5 }) });
      return { success: false, output: "Transfer requires approval", pendingApproval: true };
    });
    expect(settled).toEqual([
      { id: "slot-1", outcome: "committed" },
      { id: "slot-2", outcome: "committed" },
      { id: "slot-3", outcome: "released" },
    ]);
  });

  it("an ask leaves the slot empty, so nothing is settled", async () => {
    nextDecision = { kind: "ask", reason: "paused", limitUsd: null, usedUsd: null, usd: null, sentence: "Pause all is on, so this waits for your approval." };
    await gate.runWithSpendSlot(async (slot) => {
      const decision = await gate.gateIntoSlot(full, slot, { toolName: "t", actionKind: "k", riskReducing: false, assess: async () => ({ usd: 5 }) });
      expect(decision.kind).toBe("ask");
      expect(slot.reservationId).toBeNull();
      return { success: false, output: "asked", pendingApproval: true };
    });
    expect(settled).toEqual([]);
  });
});
