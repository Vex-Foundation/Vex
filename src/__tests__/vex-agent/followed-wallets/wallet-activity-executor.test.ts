import { describe, expect, it, vi } from "vitest";

// The chain table reads Blockscout overrides from the config store; never the real one here.
vi.mock("@config/store.js", () => ({ loadConfig: () => ({ blockscoutBaseUrls: {} }) }));

import type {
  FollowedWalletRow,
  RecordReadResult,
  WalletActivityRow,
  WalletReadRecord,
} from "@vex-agent/db/repos/followed-wallets.js";
import { listFollowableChains } from "@vex-agent/followed-wallets/chains.js";
import {
  runWalletActivityTick,
  solanaPageReader,
  startWalletActivityExecutor,
  type WalletActivityExecutorDeps,
  type WalletPageRead,
} from "@vex-agent/followed-wallets/wallet-activity-executor.js";
import type { WalletActivityEvent } from "@vex-agent/followed-wallets/wallet-activity-bus.js";

const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const OTHER = "0x0000000000000000000000000000000000000001";
const SOL = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const NOW = new Date("2026-12-07T12:00:00.000Z");

function wallet(over: Partial<FollowedWalletRow> = {}): FollowedWalletRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    chain: "base",
    chainId: 8453,
    address: EVM,
    label: "Vitalik",
    cursor: null,
    checkedAt: null,
    readStatus: "pending",
    readReason: null,
    origin: "app",
    sessionId: null,
    createdAt: NOW.toISOString(),
    ...over,
  };
}

function evmPage(hashes: readonly string[], hasMore = false, from = EVM, to = OTHER): WalletPageRead {
  return {
    ok: true,
    page: {
      items: hashes.map((id) => ({ id, pending: false, direction: from === EVM ? (to === EVM ? "self" : "sent") : "received" })),
      hasMore,
      boundedByCursor: false,
    },
  };
}

interface Harness {
  readonly deps: WalletActivityExecutorDeps;
  readonly records: Array<{ walletId: string; expected: string | null; record: WalletReadRecord }>;
  readonly events: WalletActivityEvent[];
  readonly evmReads: Array<{ chainId: number; address: string }>;
  readonly solReads: Array<{ address: string; until: string | null }>;
}

function harness(
  wallets: readonly FollowedWalletRow[],
  reads: { evm?: WalletPageRead; sol?: WalletPageRead },
  recordResult?: (w: FollowedWalletRow, record: WalletReadRecord) => RecordReadResult,
): Harness {
  const records: Harness["records"] = [];
  const events: WalletActivityEvent[] = [];
  const evmReads: Harness["evmReads"] = [];
  const solReads: Harness["solReads"] = [];
  const byId = new Map(wallets.map((w) => [w.id, w]));
  const deps: WalletActivityExecutorDeps = {
    listDue: async () => [...wallets],
    chainOf: (slug) => listFollowableChains().available.find((c) => c.chain === slug) ?? null,
    readEvm: async (chainId, address) => {
      evmReads.push({ chainId, address });
      return reads.evm ?? evmPage([]);
    },
    readSolana: async (address, until) => {
      solReads.push({ address, until });
      return reads.sol ?? { ok: true, page: { items: [], hasMore: false, boundedByCursor: until !== null } };
    },
    recordRead: async (walletId, expected, record) => {
      records.push({ walletId, expected, record });
      const w = byId.get(walletId);
      if (w === undefined) return { recorded: false };
      if (recordResult !== undefined) return recordResult(w, record);
      if (record.kind !== "ok" || record.activity === null) return { recorded: true, wallet: w, activity: null };
      const activity: WalletActivityRow = {
        id: "22222222-2222-4222-8222-222222222222",
        walletId,
        chain: w.chain,
        chainId: w.chainId,
        address: w.address,
        label: w.label,
        latest: record.activity.latest,
        count: record.activity.count,
        capped: record.activity.capped,
        direction: record.activity.direction,
        detectedAt: NOW.toISOString(),
        acknowledgedAt: null,
      };
      return { recorded: true, wallet: w, activity };
    },
    emit: (event) => events.push({ type: "engine.followed_wallets.activity", ...event }),
    now: () => NOW,
  };
  return { deps, records, events, evmReads, solReads };
}

describe("runWalletActivityTick", () => {
  it("does nothing with no wallets followed", async () => {
    const h = harness([], {});
    expect(await runWalletActivityTick(h.deps)).toEqual({ due: 0, read: 0, unavailable: 0, announced: 0, lostRaces: 0 });
  });

  it("stores the cursor silently on a first read", async () => {
    const h = harness([wallet()], { evm: evmPage(["0xc", "0xb", "0xa"]) });
    const report = await runWalletActivityTick(h.deps);
    expect(report).toMatchObject({ read: 1, announced: 0 });
    expect(h.evmReads).toEqual([{ chainId: 8453, address: EVM }]);
    expect(h.records).toEqual([{ walletId: wallet().id, expected: null, record: { kind: "ok", cursor: "0xc", activity: null } }]);
    expect(h.events).toEqual([]);
  });

  it("only updates the check time on an unchanged page", async () => {
    const h = harness([wallet({ cursor: "0xc", readStatus: "ok" })], { evm: evmPage(["0xc", "0xb"]) });
    await runWalletActivityTick(h.deps);
    expect(h.records[0]?.record).toEqual({ kind: "ok", cursor: "0xc", activity: null });
    expect(h.events).toEqual([]);
  });

  it("counts new transactions back to the cursor and announces once, after the write", async () => {
    const h = harness([wallet({ cursor: "0xb", readStatus: "ok" })], { evm: evmPage(["0xe", "0xd", "0xc", "0xb"], true, OTHER, EVM) });
    const report = await runWalletActivityTick(h.deps);
    expect(report).toMatchObject({ read: 1, announced: 1 });
    expect(h.records[0]).toMatchObject({
      expected: "0xb",
      record: { kind: "ok", cursor: "0xe", activity: { latest: "0xe", count: 3, capped: false, direction: "received" } },
    });
    expect(h.events).toEqual([
      expect.objectContaining({ walletId: wallet().id, chain: "base", label: "Vitalik", latest: "0xe", count: 3, capped: false, direction: "received" }),
    ]);
  });

  it("reports 50+ when the cursor is past a full page", async () => {
    const hashes = Array.from({ length: 50 }, (_, i) => `0x${i}`);
    const h = harness([wallet({ cursor: "0xold", readStatus: "ok" })], { evm: evmPage(hashes, true) });
    await runWalletActivityTick(h.deps);
    expect(h.events[0]).toMatchObject({ count: 50, capped: true });
  });

  it("reads Solana until the cursor and counts every signature, with no direction", async () => {
    const sol = wallet({ chain: "solana", chainId: null, address: SOL, cursor: "sigOld", readStatus: "ok" });
    const h = harness([sol], {
      sol: {
        ok: true,
        page: {
          items: [{ id: "sig2", pending: false, direction: null }, { id: "sig1", pending: false, direction: null }],
          hasMore: false,
          boundedByCursor: true,
        },
      },
    });
    await runWalletActivityTick(h.deps);
    expect(h.solReads).toEqual([{ address: SOL, until: "sigOld" }]);
    expect(h.events[0]).toMatchObject({ chain: "solana", count: 2, capped: false, direction: null, latest: "sig2" });
  });

  it("announces nothing when the cursor race was lost", async () => {
    const h = harness([wallet({ cursor: "0xb", readStatus: "ok" })], { evm: evmPage(["0xc", "0xb"]) }, () => ({ recorded: false }));
    const report = await runWalletActivityTick(h.deps);
    expect(report).toMatchObject({ lostRaces: 1, announced: 0 });
    expect(h.events).toEqual([]);
  });

  it("marks a failed read unavailable with its reason and keeps going", async () => {
    const second = wallet({ id: "33333333-3333-4333-8333-333333333333", chain: "solana", chainId: null, address: SOL });
    const h = harness([wallet({ cursor: "0xb", readStatus: "ok" }), second], { evm: { ok: false, reason: "http_429" } });
    const report = await runWalletActivityTick(h.deps);
    expect(report).toMatchObject({ unavailable: 1, read: 1 });
    expect(h.records.map((r) => r.record)).toEqual([
      { kind: "unavailable", reason: "http_429" },
      { kind: "ok", cursor: null, activity: null },
    ]);
  });

  it("marks a wallet on a chain no longer offered unavailable, reading nothing", async () => {
    const h = harness([wallet({ chain: "bsc", chainId: 56 })], {});
    await runWalletActivityTick(h.deps);
    expect(h.evmReads).toEqual([]);
    expect(h.records[0]?.record).toEqual({ kind: "unavailable", reason: "chain_unavailable" });
  });

  it("turns a thrown read into an unavailable wallet", async () => {
    const h = harness([wallet()], {});
    const deps: WalletActivityExecutorDeps = {
      ...h.deps,
      readEvm: async () => {
        throw new Error("boom");
      },
    };
    await runWalletActivityTick(deps);
    expect(h.records[0]?.record).toEqual({ kind: "unavailable", reason: "read_failed" });
  });
});

describe("solanaPageReader", () => {
  it("bounds the page by the cursor only when there is one", async () => {
    const seen: Array<string | null | undefined> = [];
    const read = solanaPageReader({
      read: async (_address, options) => {
        seen.push(options?.until);
        return { status: "ok", items: [], hasMore: false };
      },
    });
    expect(await read(SOL, null)).toMatchObject({ ok: true, page: { boundedByCursor: false } });
    expect(await read(SOL, "sig")).toMatchObject({ ok: true, page: { boundedByCursor: true } });
    expect(seen).toEqual([null, "sig"]);
  });
});

describe("startWalletActivityExecutor", () => {
  it("runs one tick at a time and stops by aborting the read in flight", async () => {
    let aborted = false;
    const h = harness([wallet()], {});
    const handle = startWalletActivityExecutor({
      firstTickMs: 0,
      intervalMs: 60_000,
      deps: {
        ...h.deps,
        readEvm: (_chainId, _address, signal) =>
          new Promise<WalletPageRead>((_resolve, reject) => {
            signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("aborted"));
            });
          }),
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await handle.stop();
    expect(aborted).toBe(true);
    expect(h.records).toEqual([]);
    expect(h.events).toEqual([]);
  });
});
