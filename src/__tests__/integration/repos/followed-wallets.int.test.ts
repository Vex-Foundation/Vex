/**
 * Integration: the followed wallet repo against real Postgres. The limit holds
 * under concurrent follows (the advisory lock), a duplicate notice is stored
 * once, and a read that lost the cursor race records nothing.
 */

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { closePool, execute } from "@vex-agent/db/client.js";
import * as repo from "@vex-agent/db/repos/followed-wallets.js";

const SOL_ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

function walletInput(n: number, over: Partial<repo.NewFollowedWallet> = {}): repo.NewFollowedWallet {
  return {
    chain: "base",
    chainId: 8453,
    address: `0x${n.toString(16).padStart(40, "0")}`,
    label: `W${n}`,
    origin: "app",
    sessionId: null,
    ...over,
  };
}

async function follow(n: number, over: Partial<repo.NewFollowedWallet> = {}): Promise<repo.FollowedWalletRow> {
  const result = await repo.followWallet(walletInput(n, over), 10);
  if (!result.ok) throw new Error(`follow refused: ${result.reason}`);
  return result.wallet;
}

const AT = new Date("2026-12-07T12:00:00.000Z");

beforeEach(async () => {
  await execute("DELETE FROM followed_wallets");
});

afterAll(async () => {
  await execute("DELETE FROM followed_wallets");
  await closePool();
});

describe("follow and unfollow", () => {
  it("stores a wallet pending and lists it", async () => {
    const wallet = await follow(1);
    expect(wallet).toMatchObject({ chain: "base", chainId: 8453, label: "W1", readStatus: "pending", cursor: null });
    expect((await repo.listWallets()).map((w) => w.id)).toEqual([wallet.id]);
    expect(await repo.findWallet("base", wallet.address)).toMatchObject({ id: wallet.id });
  });

  it("refuses the same address on the same chain, returning the row that exists", async () => {
    const first = await follow(1);
    const again = await repo.followWallet(walletInput(1), 10);
    expect(again).toMatchObject({ ok: false, reason: "already_followed", wallet: { id: first.id } });
  });

  it("refuses the 11th wallet when two follows race at 9", async () => {
    for (let n = 0; n < 9; n++) await follow(n);
    const results = await Promise.all([repo.followWallet(walletInput(100), 10), repo.followWallet(walletInput(101), 10)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "wallet_limit" }]);
    expect(await repo.listWallets()).toHaveLength(10);
  });

  it("stores a dangling session id as null", async () => {
    const wallet = await follow(1, { origin: "chat", sessionId: "no-such-session" });
    expect(wallet).toMatchObject({ origin: "chat", sessionId: null });
  });

  it("unfollows by id, once", async () => {
    const wallet = await follow(1);
    expect(await repo.unfollowWallet(wallet.id)).toMatchObject({ id: wallet.id });
    expect(await repo.unfollowWallet(wallet.id)).toBeNull();
    expect(await repo.listWallets()).toEqual([]);
  });

  it("lists never-read wallets first, then the oldest check", async () => {
    const a = await follow(1);
    const b = await follow(2);
    const c = await follow(3);
    await repo.recordRead(a.id, null, { kind: "ok", cursor: "0xa", activity: null }, new Date("2026-12-07T10:00:00Z"));
    await repo.recordRead(c.id, null, { kind: "ok", cursor: "0xc", activity: null }, new Date("2026-12-07T09:00:00Z"));
    expect((await repo.listDue(10)).map((w) => w.id)).toEqual([b.id, c.id, a.id]);
    expect((await repo.listDue(1)).map((w) => w.id)).toEqual([b.id]);
  });
});

describe("recordRead", () => {
  it("stores the first cursor with no notice", async () => {
    const wallet = await follow(1);
    const result = await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "0xnew", activity: null }, AT);
    expect(result).toMatchObject({
      recorded: true,
      activity: null,
      wallet: { cursor: "0xnew", readStatus: "ok", checkedAt: AT.toISOString() },
    });
  });

  it("moves the cursor and stores one notice", async () => {
    const wallet = await follow(1);
    await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "0xold", activity: null }, AT);
    const result = await repo.recordRead(
      wallet.id,
      "0xold",
      { kind: "ok", cursor: "0xnew", activity: { latest: "0xnew", count: 3, capped: false, direction: "received" } },
      AT,
    );
    expect(result).toMatchObject({
      recorded: true,
      wallet: { cursor: "0xnew" },
      activity: { walletId: wallet.id, chain: "base", chainId: 8453, label: "W1", latest: "0xnew", count: 3, direction: "received" },
    });
    expect(await repo.listUnacknowledgedActivity(10)).toHaveLength(1);
  });

  it("stores a duplicate notice once", async () => {
    const wallet = await follow(1);
    const activity = { latest: "0xnew", count: 2, capped: false, direction: "sent" as const };
    await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "0xnew", activity }, AT);
    const replay = await repo.recordRead(wallet.id, "0xnew", { kind: "ok", cursor: "0xnew", activity }, AT);
    expect(replay).toMatchObject({ recorded: true, activity: null });
    expect(await repo.listUnacknowledgedActivity(10)).toHaveLength(1);
  });

  it("records nothing when the cursor moved under the read", async () => {
    const wallet = await follow(1);
    await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "0xa", activity: null }, AT);
    // Two passes read cursor 0xa; the first one wins.
    const winner = await repo.recordRead(
      wallet.id,
      "0xa",
      { kind: "ok", cursor: "0xb", activity: { latest: "0xb", count: 1, capped: false, direction: "sent" } },
      AT,
    );
    const loser = await repo.recordRead(
      wallet.id,
      "0xa",
      { kind: "ok", cursor: "0xc", activity: { latest: "0xc", count: 2, capped: false, direction: "sent" } },
      AT,
    );
    expect(winner).toMatchObject({ recorded: true });
    expect(loser).toEqual({ recorded: false });
    expect((await repo.getWallet(wallet.id))?.cursor).toBe("0xb");
    expect((await repo.listUnacknowledgedActivity(10)).map((a) => a.latest)).toEqual(["0xb"]);
  });

  it("records nothing for a wallet unfollowed under the read", async () => {
    const wallet = await follow(1);
    await repo.unfollowWallet(wallet.id);
    expect(await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "0xa", activity: null }, AT)).toEqual({
      recorded: false,
    });
  });

  it("marks a failed read unavailable and keeps the cursor", async () => {
    const wallet = await follow(1);
    await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "0xa", activity: null }, AT);
    const failed = await repo.recordRead(wallet.id, "0xa", { kind: "unavailable", reason: "http_429" }, AT);
    expect(failed).toMatchObject({ recorded: true, wallet: { cursor: "0xa", readStatus: "unavailable", readReason: "http_429" } });
    const recovered = await repo.recordRead(wallet.id, "0xa", { kind: "ok", cursor: "0xa", activity: null }, AT);
    expect(recovered).toMatchObject({ wallet: { readStatus: "ok", readReason: null } });
  });

  it("stores a Solana notice with no direction", async () => {
    const wallet = await follow(1, { chain: "solana", chainId: null, address: SOL_ADDRESS });
    await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "sigA", activity: null }, AT);
    const result = await repo.recordRead(
      wallet.id,
      "sigA",
      { kind: "ok", cursor: "sigB", activity: { latest: "sigB", count: 50, capped: true, direction: null } },
      AT,
    );
    expect(result).toMatchObject({ activity: { chain: "solana", chainId: null, count: 50, capped: true, direction: null } });
  });
});

describe("activity", () => {
  it("acknowledges notices once and lists each wallet's newest", async () => {
    const a = await follow(1);
    const b = await follow(2);
    await repo.recordRead(a.id, null, { kind: "ok", cursor: "0xa1", activity: { latest: "0xa1", count: 1, capped: false, direction: "sent" } }, new Date("2026-12-07T10:00:00Z"));
    await repo.recordRead(a.id, "0xa1", { kind: "ok", cursor: "0xa2", activity: { latest: "0xa2", count: 1, capped: false, direction: "self" } }, new Date("2026-12-07T11:00:00Z"));
    await repo.recordRead(b.id, null, { kind: "ok", cursor: "0xb1", activity: { latest: "0xb1", count: 4, capped: false, direction: "received" } }, new Date("2026-12-07T10:30:00Z"));
    const unacked = await repo.listUnacknowledgedActivity(10);
    expect(unacked.map((x) => x.latest)).toEqual(["0xa2", "0xb1", "0xa1"]);
    const [newest, , oldest] = unacked.map((x) => x.id);
    if (newest === undefined || oldest === undefined) throw new Error("expected three notices");
    expect(await repo.acknowledgeActivity([newest, oldest])).toBe(2);
    expect(await repo.acknowledgeActivity([newest])).toBe(0);
    expect((await repo.listUnacknowledgedActivity(10)).map((x) => x.latest)).toEqual(["0xb1"]);
    const latest = await repo.listLatestActivity();
    expect(new Map(latest.map((x) => [x.walletId, x.latest]))).toEqual(new Map([[a.id, "0xa2"], [b.id, "0xb1"]]));
    expect(await repo.acknowledgeActivity([])).toBe(0);
  });
});
