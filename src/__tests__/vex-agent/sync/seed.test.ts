import { requireValue } from "../../helpers/require-value.js";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockExecute = vi.fn().mockResolvedValue(1);

vi.mock("@vex-agent/db/client.js", () => ({
  execute: (...args: unknown[]) => mockExecute(...args),
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn().mockResolvedValue(null),
  getPool: vi.fn(),
}));

const { seedSyncJobs } = await import("../../../vex-agent/sync/seed.js");

describe("seedSyncJobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("inserts 25 sync jobs", async () => {
    // Agent Scan added the _global/agent_activity_repair periodic job and
    // removed the polymarket/balances post_mutation job (polymarket removed).
    // Phase-2 bridge (W4) added the _global/bridge_activity_repair periodic sweep
    // and the relay/balances post_mutation job (khalani parity). Agent Scan
    // Phase 3 removed both Hyperliquid reconciliation rows (namespace
    // "_global" periodic + namespace "hyperliquid" post_mutation). W5 (K1,
    // migration 049) added the _global/solana_activity_repair periodic
    // sweep seed - net 10. The Trench fix wave added the
    // _global/launch_identity_repair periodic sweep seed - net 11. Its
    // seed↔tick↔worker lockstep is pinned in
    // `periodic-sync-registration.test.ts`; this count is only the row total.
    // The form-expiry sweep (`launch_form_expiry`) makes 12. Wave P added the
    // _global/balances_snapshot post_mutation job (enqueued on terminalization,
    // never timed) - net 13. The Trench attribution retry lane
    // (`launch_attribution`, periodic 120s) makes 14. The AgentScan reporting
    // lane (`agentscan_report`, periodic 30s) makes 15. The AgentScan
    // token-attestation sweep (`agentscan_attest`, periodic 300s) makes 16.
    // The pools.fun attribution retry lane (`pools_attribution`, periodic
    // 120s) makes 17 - a SECOND badge sweep, against a different partner and
    // a different attest string, not a widening of the trench one. The
    // Virtuals keeper-launch reconciliation (`virtuals_keeper_launch`, periodic
    // 30s) made 18 - the only sweep in the tree that waits on SOMEBODY ELSE'S
    // transaction, the venue keeper's `launch()`, and the reason a Virtuals
    // launch has a durable `awaiting_keeper` state at all (migration 110).
    // Migration 108 then retired Trench Express and UNSEEDED its attribution
    // retry lane, taking the total to 17. The seed row is only removed for
    // FRESH databases; 108 disables the already-installed one, because deleting
    // a definition never reaches a database that already has it.
    // The Lighter integration (2026-09-07) adds three global sweeps:
    // `lighter_deposit_repair` (evidence-only deposit crash recovery),
    // `lighter_withdrawal_repair` (bounded withdrawal recovery) and
    // `lighter_order_repair` (bounded public order repair), taking the total to 20.
    // The Lighter AgentScan reporting lane then adds `lighter_position_snapshot`
    // (periodic 300s), the account-wide position observation AgentScan shows
    // beside Vex-authored fills - a projection, not activity, which is why it is
    // its own sweep rather than another arm of a repair - taking the total to 21.
    // Lighter nonce-lock recovery then adds `lighter_lifecycle_repair` (periodic
    // 60s, the close/cancel/modify twin of the order sweep) and
    // `lighter_oco_repair` (periodic 300s), so a stuck reservation no one is
    // retrying is released in the background - taking the total to 23.
    // `lighter_nonce_owner_repair` (periodic 60s) then covers the leverage-change
    // and fee-authorization reservations those sweeps do not - taking it to 24.
    // The ask-user expiry sweep (`ask_user_expiry`, periodic 60s) makes 25.
    await seedSyncJobs();
    expect(mockExecute).toHaveBeenCalledTimes(25);
  });

  it("uses ON CONFLICT DO NOTHING (idempotent)", async () => {
    await seedSyncJobs();
    for (const call of mockExecute.mock.calls) {
      expect(call[0]).toContain("ON CONFLICT");
      expect(call[0]).toContain("DO NOTHING");
    }
  });

  it("seeds _global periodic job with 300s interval", async () => {
    await seedSyncJobs();
    const globalCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[0] === "_global",
    );
    expect(globalCall).toBeDefined();
    expect((globalCall![1] as unknown[])[3]).toBe("periodic");
    expect((globalCall![1] as unknown[])[4]).toBe(300);
  });

  it("seeds per-namespace post_mutation jobs without interval", async () => {
    await seedSyncJobs();
    const postMutationCalls = mockExecute.mock.calls.filter(
      (call: unknown[]) => (call[1] as unknown[])[3] === "post_mutation",
    );
    // khalani, solana, kyberswap, pendle, relay (polymarket, hyperliquid
    // removed) + Wave P's _global/balances_snapshot, which is post_mutation
    // rather than periodic because it is ENQUEUED on terminalization.
    expect(postMutationCalls).toHaveLength(6);
    for (const call of postMutationCalls) {
      expect((call[1] as unknown[])[4]).toBeNull(); // no interval
    }
  });

  it("balance jobs reference khalani.tokens.balances as readToolId", async () => {
    await seedSyncJobs();
    const balanceCalls = mockExecute.mock.calls.filter(
      (call: unknown[]) => (call[1] as unknown[])[1] === "balances",
    );
    for (const call of balanceCalls) {
      expect((call[1] as unknown[])[2]).toBe("khalani.tokens.balances");
    }
  });

  it("seeds a pendle post_mutation balances job (immediate post-trade refresh)", async () => {
    await seedSyncJobs();
    const pendleCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[0] === "pendle",
    );
    expect(pendleCall).toBeDefined();
    expect((pendleCall![1] as unknown[])[1]).toBe("balances"); // sync_type
    expect((pendleCall![1] as unknown[])[3]).toBe("post_mutation"); // strategy
    expect((pendleCall![1] as unknown[])[4]).toBeNull(); // no interval
  });

  it("seeds prediction_settlement periodic job", async () => {
    await seedSyncJobs();
    const settlementCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[1] === "prediction_settlement",
    );
    expect(settlementCall).toBeDefined();
    expect((settlementCall![1] as unknown[])[0]).toBe("_global");
    expect((settlementCall![1] as unknown[])[2]).toBeNull(); // no readToolId
    expect((settlementCall![1] as unknown[])[3]).toBe("periodic");
    expect((settlementCall![1] as unknown[])[4]).toBe(300);
  });

  it("seeds a relay post_mutation balances job (bridge balance refresh parity, W7b/B8)", async () => {
    await seedSyncJobs();
    const relayCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[0] === "relay",
    );
    expect(relayCall).toBeDefined();
    expect((relayCall![1] as unknown[])[1]).toBe("balances"); // sync_type
    expect((relayCall![1] as unknown[])[2]).toBe("khalani.tokens.balances"); // readToolId (khalani-backed reads)
    expect((relayCall![1] as unknown[])[3]).toBe("post_mutation"); // strategy
    expect((relayCall![1] as unknown[])[4]).toBeNull(); // no interval
  });

  it("seeds bridge_activity_repair periodic job with 120s interval (Phase-2 W4)", async () => {
    await seedSyncJobs();
    const bridgeCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[1] === "bridge_activity_repair",
    );
    expect(bridgeCall).toBeDefined();
    expect((bridgeCall![1] as unknown[])[0]).toBe("_global");
    expect((bridgeCall![1] as unknown[])[2]).toBeNull(); // no readToolId
    expect((bridgeCall![1] as unknown[])[3]).toBe("periodic");
    expect((bridgeCall![1] as unknown[])[4]).toBe(120);
  });

  it("seeds agent_activity_repair periodic job with 30s interval (status-only sweep, migration 061)", async () => {
    await seedSyncJobs();
    const repairCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[1] === "agent_activity_repair",
    );
    expect(repairCall).toBeDefined();
    expect((repairCall![1] as unknown[])[0]).toBe("_global");
    expect((repairCall![1] as unknown[])[2]).toBeNull(); // no readToolId
    expect((repairCall![1] as unknown[])[3]).toBe("periodic");
    expect((repairCall![1] as unknown[])[4]).toBe(30);
  });

  it("seeds evidence-only Lighter deposit repair every 30 seconds", async () => {
    await seedSyncJobs();
    const repairCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[1] === "lighter_deposit_repair",
    );
    expect(repairCall).toBeDefined();
    expect((requireValue(repairCall)[1] as unknown[])[0]).toBe("_global");
    expect((requireValue(repairCall)[1] as unknown[])[2]).toBeNull();
    expect((requireValue(repairCall)[1] as unknown[])[3]).toBe("periodic");
    expect((requireValue(repairCall)[1] as unknown[])[4]).toBe(30);
  });

  it("seeds evidence-only Lighter withdrawal repair every minute", async () => {
    await seedSyncJobs();
    const repairCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[1] === "lighter_withdrawal_repair",
    );
    expect(repairCall).toBeDefined();
    expect((requireValue(repairCall)[1] as unknown[])[0]).toBe("_global");
    expect((requireValue(repairCall)[1] as unknown[])[2]).toBeNull();
    expect((requireValue(repairCall)[1] as unknown[])[3]).toBe("periodic");
    expect((requireValue(repairCall)[1] as unknown[])[4]).toBe(60);
  });

  it("seeds bounded public Lighter order repair every five minutes", async () => {
    await seedSyncJobs();
    const repairCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[1] === "lighter_order_repair",
    );
    expect(repairCall).toBeDefined();
    expect((requireValue(repairCall)[1] as unknown[])[0]).toBe("_global");
    expect((requireValue(repairCall)[1] as unknown[])[2]).toBeNull();
    expect((requireValue(repairCall)[1] as unknown[])[3]).toBe("periodic");
    expect((requireValue(repairCall)[1] as unknown[])[4]).toBe(300);
  });

  it("seeds solana_activity_repair periodic job with 30s interval (status-only sweep, migration 061)", async () => {
    await seedSyncJobs();
    const solanaRepairCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[1] === "solana_activity_repair",
    );
    expect(solanaRepairCall).toBeDefined();
    expect((solanaRepairCall![1] as unknown[])[0]).toBe("_global");
    expect((solanaRepairCall![1] as unknown[])[2]).toBeNull(); // no readToolId
    expect((solanaRepairCall![1] as unknown[])[3]).toBe("periodic");
    expect((solanaRepairCall![1] as unknown[])[4]).toBe(30);
  });

  it("no longer seeds a polymarket/balances job (Agent Scan removed Polymarket)", async () => {
    await seedSyncJobs();
    const polymarketCall = mockExecute.mock.calls.find(
      (call: unknown[]) => (call[1] as unknown[])[0] === "polymarket",
    );
    expect(polymarketCall).toBeUndefined();
  });

  it("no longer seeds Hyperliquid reconciliation jobs (Agent Scan Phase 3 removed Hyperliquid)", async () => {
    await seedSyncJobs();
    const calls = mockExecute.mock.calls.filter(
      (call: unknown[]) => (call[1] as unknown[])[1] === "hyperliquid_reconcile",
    );
    expect(calls).toHaveLength(0);
  });
});
