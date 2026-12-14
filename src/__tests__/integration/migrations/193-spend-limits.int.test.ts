/**
 * Migration 193 and the spending-limits guard against real PostgreSQL.
 *
 * WHY ONLY A DATABASE CAN ANSWER THESE. The guard's promise is that two
 * actions racing for the same daily limit cannot both be admitted. That is a
 * statement about the advisory transaction lock, the sum and the insert
 * meeting inside one Postgres transaction, and no in-memory stand-in can show
 * it. The seed, the CHECKs and the compare-and-set are Postgres's too.
 *
 * The suite's `globalSetup` has already run the full migration chain. Each
 * test puts the singleton back to its seed and empties the ledger.
 */

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getPool } from "@vex-agent/db/client.js";
import {
  readSpendLimits,
  SpendLimitsRevisionConflict,
  usedLast24hUsd,
  writeSpendLimits,
} from "@vex-agent/db/repos/spend-limits.js";
import { admitAutonomousSpend, settleSpend, subscribeSpendChanges } from "@vex-agent/engine/spend/index.js";
import { runWithSpendReservation } from "@vex-agent/engine/spend/gate.js";
import { buildBridgeFeeSkippedDisclosure } from "@tools/bridge-fee/fee-disclosure.js";
import { bridgeResult } from "@vex-agent/tools/protocols/khalani/handlers/bridge-support.js";
import { broadcastUnconfirmedFailure } from "@vex-agent/tools/protocols/pendle/handlers/broadcast-unconfirmed.js";

const actor = { sessionId: "session-193-spend", missionRunId: null, projectId: null };

async function reset(): Promise<void> {
  const pool = getPool();
  await pool.query("DELETE FROM spend_ledger");
  await pool.query(
    `UPDATE spend_limits
        SET per_trade_usd = 100, daily_usd = 500, paused = false, confirmed_at = NULL,
            revision = 1, updated_at = NOW()
      WHERE id = 1`,
  );
}

beforeEach(reset);
afterAll(reset);

function ask(usd: number | null) {
  return admitAutonomousSpend({
    actor,
    permission: "full",
    approved: false,
    toolName: "kyberswap.swap.execute",
    actionKind: "user_wallet_broadcast",
    riskReducing: false,
    usd,
  });
}

async function statuses(): Promise<string[]> {
  const res = await getPool().query<{ status: string }>("SELECT status FROM spend_ledger ORDER BY created_at, id");
  return res.rows.map((row) => row.status);
}

describe("migration 193", () => {
  it("seeds the singleton at $100 per trade, $500 per day, not paused, never confirmed", async () => {
    const limits = await readSpendLimits();
    expect(limits).toMatchObject({ perTradeUsd: 100, dailyUsd: 500, paused: false, confirmedAt: null, revision: 1 });
  });

  it("holds exactly one row", async () => {
    await expect(getPool().query("INSERT INTO spend_limits (id) VALUES (2)")).rejects.toThrow();
  });

  it("refuses a negative limit, a limit above the maximum and an unknown ledger state", async () => {
    await expect(getPool().query("UPDATE spend_limits SET per_trade_usd = -1 WHERE id = 1")).rejects.toThrow();
    await expect(getPool().query("UPDATE spend_limits SET daily_usd = 1000001 WHERE id = 1")).rejects.toThrow();
    await expect(getPool().query(
      `INSERT INTO spend_ledger (id, session_id, tool_name, action_kind, usd, status)
       VALUES (gen_random_uuid(), 's', 't', 'k', 1, 'spent')`,
    )).rejects.toThrow();
  });
});

describe("writeSpendLimits", () => {
  it("compares and sets on the revision, and a stale writer is told", async () => {
    const written = await writeSpendLimits({ perTradeUsd: 50, dailyUsd: 200, paused: false, confirm: true, expectedRevision: 1 });
    expect(written).toMatchObject({ perTradeUsd: 50, dailyUsd: 200, revision: 2 });
    expect(written.confirmedAt).not.toBeNull();
    await expect(
      writeSpendLimits({ perTradeUsd: 60, dailyUsd: 200, paused: false, confirm: false, expectedRevision: 1 }),
    ).rejects.toBeInstanceOf(SpendLimitsRevisionConflict);
  });

  it("an identical write at the current revision does not move it", async () => {
    const same = await writeSpendLimits({ perTradeUsd: 100, dailyUsd: 500, paused: false, confirm: false, expectedRevision: 1 });
    expect(same.revision).toBe(1);
  });

  it("turns a limit off with null and keeps the confirmation once made", async () => {
    const first = await writeSpendLimits({ perTradeUsd: null, dailyUsd: 500, paused: false, confirm: true, expectedRevision: 1 });
    const second = await writeSpendLimits({ perTradeUsd: null, dailyUsd: 400, paused: true, confirm: false, expectedRevision: first.revision });
    expect(second).toMatchObject({ perTradeUsd: null, dailyUsd: 400, paused: true });
    expect(second.confirmedAt).toBe(first.confirmedAt);
  });
});

describe("admission under the advisory lock", () => {
  it("two concurrent admissions cannot both squeeze under the daily limit", async () => {
    await writeSpendLimits({ perTradeUsd: null, dailyUsd: 500, paused: false, confirm: false, expectedRevision: 1 });
    const decisions = await Promise.all([ask(300), ask(300), ask(300), ask(300)]);
    expect(decisions.filter((d) => d.kind === "allow")).toHaveLength(1);
    expect(decisions.filter((d) => d.kind === "ask" && d.reason === "daily")).toHaveLength(3);
    expect(await usedLast24hUsd()).toBe(300);
  });

  it("commits success, releases failure, and only the committed dollars stay counted", async () => {
    const a = await ask(60);
    const b = await ask(70);
    if (a.kind !== "allow" || b.kind !== "allow") throw new Error("expected both admitted");
    expect(await usedLast24hUsd()).toBe(130);
    await settleSpend(a.reservationId, "released");
    await settleSpend(b.reservationId, "committed");
    await settleSpend(b.reservationId, "released");
    expect(await statuses()).toEqual(["released", "committed"]);
    expect(await usedLast24hUsd()).toBe(70);
  });

  it("an expired reservation stops counting and the next admission releases it", async () => {
    await getPool().query(
      `INSERT INTO spend_ledger (id, created_at, expires_at, session_id, tool_name, action_kind, usd, status)
       VALUES (gen_random_uuid(), NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 second', 's', 't', 'k', 480, 'reserved')`,
    );
    expect(await usedLast24hUsd()).toBe(0);
    expect((await ask(90)).kind).toBe("allow");
    expect(await statuses()).toEqual(["released", "reserved"]);
  });

  it("a committed spend older than 24 hours no longer counts", async () => {
    await getPool().query(
      `INSERT INTO spend_ledger (id, created_at, expires_at, session_id, tool_name, action_kind, usd, status, settled_at)
       VALUES (gen_random_uuid(), NOW() - INTERVAL '25 hours', NOW() - INTERVAL '1 hour', 's', 't', 'k', 480, 'committed', NOW() - INTERVAL '25 hours')`,
    );
    expect(await usedLast24hUsd()).toBe(0);
    expect((await ask(100)).kind).toBe("allow");
  });

  it("signals a change after a reservation and after a settle", async () => {
    let heard = 0;
    const off = subscribeSpendChanges(() => {
      heard += 1;
    });
    const decision = await ask(10);
    if (decision.kind !== "allow") throw new Error("expected allow");
    await settleSpend(decision.reservationId, "committed");
    off();
    expect(heard).toBe(2);
  });
});

describe("real handler results through admission and settlement", () => {
  const amount = { token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", amountHuman: "120", amountRaw: "120000000" };
  const tx: `0x${string}` = `0x${"d".repeat(64)}`;

  async function admitted(usd: number): Promise<string> {
    const decision = await ask(usd);
    if (decision.kind !== "allow") throw new Error(`expected an admission, got ${decision.kind}`);
    return decision.reservationId;
  }

  it("a live Khalani bridge (never success) and a Pendle read-back failure both count; a refusal does not", async () => {
    await writeSpendLimits({ perTradeUsd: null, dailyUsd: 500, paused: false, confirm: false, expectedRevision: 1 });

    await runWithSpendReservation(await admitted(120), async () => bridgeResult({
      success: false,
      status: "pending",
      message: "deposit broadcast, fill in progress",
      executionId: 1,
      fromChainName: "Base",
      toChainName: "Arbitrum",
      routeType: "native-filler",
      etaSeconds: 30,
      amountIn: amount,
      amountOut: amount,
      vexFee: {
        disclosure: buildBridgeFeeSkippedDisclosure({ totalRaw: 120000000n, reason: "test" }),
        collection: "not_charged",
        collectionNote: "no fee",
      },
      nativeCost: {},
      legs: [{ role: "deposit", chain: "Base", txHash: tx, status: "pending" }],
      orderId: "order-1",
      depositTxHash: tx,
    }));
    await runWithSpendReservation(await admitted(200), async () =>
      broadcastUnconfirmedFailure("pendle.pt.buy", tx, new Error("receipt read timed out")));
    await runWithSpendReservation(await admitted(90), async () => ({
      success: false,
      output: "refused before signing",
      data: { _executionId: 3, status: "not_attempted", retryable: true },
    }));
    await expect(runWithSpendReservation(await admitted(50), async () => {
      throw new Error("stopped during the post-deposit poll");
    })).rejects.toThrow("stopped");

    expect(await statuses()).toEqual(["committed", "committed", "released", "committed"]);
    expect(await usedLast24hUsd()).toBe(370);
    // What is left of the $500 day is $130: a $140 action now waits.
    const next = await ask(140);
    expect(next.kind).toBe("ask");
    if (next.kind === "ask") expect(next.reason).toBe("daily");
  });
});
