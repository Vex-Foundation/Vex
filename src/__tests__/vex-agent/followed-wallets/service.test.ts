import { afterEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ blockscoutBaseUrls: {} as Record<string, string> }));
vi.mock("@config/store.js", () => ({ loadConfig: () => config }));

import type { FollowedWalletRow, NewFollowedWallet, WalletActivityRow } from "@vex-agent/db/repos/followed-wallets.js";
import { listFollowableChains } from "@vex-agent/followed-wallets/chains.js";
import {
  WALLET_LIMIT,
  acknowledgeWalletActivity,
  followWallet,
  readFollowedWallets,
  unfollowWallet,
  type FollowedWalletServiceDeps,
} from "@vex-agent/followed-wallets/service.js";

const EVM = "0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const SOL = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const ID = "11111111-1111-4111-8111-111111111111";

function row(input: NewFollowedWallet, id = ID): FollowedWalletRow {
  return {
    id,
    chain: input.chain,
    chainId: input.chainId,
    address: input.address,
    label: input.label,
    cursor: null,
    checkedAt: null,
    readStatus: "pending",
    readReason: null,
    origin: input.origin,
    sessionId: input.sessionId,
    createdAt: "2026-12-07T12:00:00.000Z",
  };
}

interface FakeRepo {
  readonly deps: FollowedWalletServiceDeps;
  readonly follows: NewFollowedWallet[];
  readonly unfollowed: string[];
  readonly acked: string[][];
}

function fakeRepo(
  over: Partial<FollowedWalletServiceDeps["repo"]> = {},
  chains: FollowedWalletServiceDeps["listFollowableChains"] = listFollowableChains,
): FakeRepo {
  const follows: NewFollowedWallet[] = [];
  const unfollowed: string[] = [];
  const acked: string[][] = [];
  const repo: FollowedWalletServiceDeps["repo"] = {
    listWallets: async () => [],
    listLatestActivity: async () => [],
    followWallet: async (input) => {
      follows.push(input);
      return { ok: true, wallet: row(input) };
    },
    unfollowWallet: async (id) => {
      unfollowed.push(id);
      return row({ chain: "solana", chainId: null, address: SOL, label: null, origin: "app", sessionId: null }, id);
    },
    findWallet: async () => null,
    listUnacknowledgedActivity: async () => [],
    acknowledgeActivity: async (ids: readonly string[]) => {
      acked.push([...ids]);
      return ids.length;
    },
    ...over,
  };
  return { deps: { repo, listFollowableChains: chains }, follows, unfollowed, acked };
}

afterEach(() => {
  config.blockscoutBaseUrls = {};
});

describe("followable chains", () => {
  it("offers Solana and every chain whose Blockscout host passed the probe", () => {
    const chains = listFollowableChains();
    expect(chains.available.map((c) => [c.chain, c.chainId, c.source])).toEqual([
      ["solana", null, "solana_rpc"],
      ["ethereum", 1, "blockscout"],
      ["arbitrum", 42161, "blockscout"],
      ["polygon", 137, "blockscout"],
      ["optimism", 10, "blockscout"],
      ["base", 8453, "blockscout"],
      ["robinhood", 4663, "blockscout"],
      ["arc", 5042, "blockscout"],
    ]);
  });

  it("gives each of the other 12 chains its reason, naming the override that would make it followable", () => {
    const chains = listFollowableChains();
    expect(chains.unavailable.map((c) => c.chain)).toEqual([
      "bsc", "avalanche", "linea", "mantle", "sonic", "berachain",
      "ronin", "unichain", "hyperevm", "plasma", "monad", "megaeth",
    ]);
    for (const c of chains.unavailable) {
      expect(c.reason).toBe("no_keyless_source");
      expect(c.message).toContain(c.name);
      expect(c.message).toContain("Chain endpoints");
    }
  });

  it("offers a chain the user gave a Blockscout URL", () => {
    config.blockscoutBaseUrls["56"] = "https://bsc-explorer.example";
    const chains = listFollowableChains();
    expect(chains.available.map((c) => c.chain)).toContain("bsc");
    expect(chains.unavailable.map((c) => c.chain)).not.toContain("bsc");
  });

  it("names an invalid stored URL instead of offering the chain or throwing", () => {
    config.blockscoutBaseUrls["56"] = "http://not-loopback.example";
    const bsc = listFollowableChains().unavailable.find((c) => c.chain === "bsc");
    expect(bsc).toMatchObject({ reason: "override_invalid" });
    expect(bsc?.message).not.toContain("not-loopback");
  });
});

describe("followWallet", () => {
  it("stores an EVM address lowercase with its chain id and label", async () => {
    const fake = fakeRepo();
    const result = await followWallet({ chain: "robinhood", address: EVM, label: "  Vitalik  ", origin: "chat", sessionId: "s1" }, fake.deps);
    await followWallet({ chain: "base", address: EVM, origin: "app" }, fake.deps);
    expect(result).toMatchObject({ ok: true });
    expect(fake.follows).toEqual([
      { chain: "robinhood", chainId: 4663, address: EVM.toLowerCase(), label: "Vitalik", origin: "chat", sessionId: "s1" },
      { chain: "base", chainId: 8453, address: EVM.toLowerCase(), label: null, origin: "app", sessionId: null },
    ]);
  });

  it("accepts a chain id and keeps a Solana address as written", async () => {
    const fake = fakeRepo();
    await followWallet({ chain: "4663", address: EVM, origin: "app" }, fake.deps);
    await followWallet({ chain: "SOL", address: SOL, label: "", origin: "app" }, fake.deps);
    expect(fake.follows.map((f) => [f.chain, f.chainId, f.address, f.label])).toEqual([
      ["robinhood", 4663, EVM.toLowerCase(), null],
      ["solana", null, SOL, null],
    ]);
  });

  it("refuses an unknown chain, and a known chain with no source, with its reason", async () => {
    const fake = fakeRepo();
    const unknown = await followWallet({ chain: "dogechain", address: EVM, origin: "app" }, fake.deps);
    expect(unknown).toMatchObject({ ok: false, reason: "unsupported_chain" });
    const bsc = await followWallet({ chain: "bsc", address: EVM, origin: "app" }, fake.deps);
    expect(bsc).toMatchObject({ ok: false, reason: "unsupported_chain", message: expect.stringContaining("no free transaction source for BSC") });
    config.blockscoutBaseUrls["56"] = "https://bsc-explorer.example";
    expect(await followWallet({ chain: "bsc", address: EVM, origin: "app" }, fake.deps)).toMatchObject({ ok: true });
    expect(fake.follows.map((f) => [f.chain, f.chainId])).toEqual([["bsc", 56]]);
  });

  it("refuses an address of the wrong family", async () => {
    const fake = fakeRepo();
    expect(await followWallet({ chain: "solana", address: EVM, origin: "app" }, fake.deps)).toMatchObject({
      ok: false,
      reason: "invalid_address",
      message: expect.stringContaining("base58"),
    });
    expect(await followWallet({ chain: "robinhood", address: SOL, origin: "app" }, fake.deps)).toMatchObject({
      ok: false,
      reason: "invalid_address",
    });
    expect(fake.follows).toEqual([]);
  });

  it("refuses a label over 40 characters and strips control characters", async () => {
    const fake = fakeRepo();
    expect(await followWallet({ chain: "solana", address: SOL, label: "x".repeat(41), origin: "app" }, fake.deps)).toMatchObject({
      ok: false,
      reason: "invalid_label",
    });
    await followWallet({ chain: "solana", address: SOL, label: `a\u0007b${"c".repeat(38)}`, origin: "app" }, fake.deps);
    expect(fake.follows[0]?.label).toBe(`ab${"c".repeat(38)}`);
  });

  it("passes the limit to the repo and words its refusals", async () => {
    let limitSeen = 0;
    const full = fakeRepo({
      followWallet: async (_input, limit) => {
        limitSeen = limit;
        return { ok: false, reason: "wallet_limit" };
      },
    });
    expect(await followWallet({ chain: "solana", address: SOL, origin: "app" }, full.deps)).toMatchObject({
      ok: false,
      reason: "wallet_limit",
    });
    expect(limitSeen).toBe(WALLET_LIMIT);
    const dup = fakeRepo({
      followWallet: async (input) => ({ ok: false, reason: "already_followed", wallet: row(input) }),
    });
    expect(await followWallet({ chain: "solana", address: SOL, origin: "app" }, dup.deps)).toMatchObject({
      ok: false,
      reason: "already_followed",
    });
  });
});

describe("unfollowWallet", () => {
  it("unfollows by id", async () => {
    const fake = fakeRepo();
    expect(await unfollowWallet({ id: ID }, fake.deps)).toMatchObject({ ok: true, wallet: { id: ID } });
    expect(fake.unfollowed).toEqual([ID]);
  });

  it("refuses a malformed or unknown id", async () => {
    const fake = fakeRepo({ unfollowWallet: async () => null });
    expect(await unfollowWallet({ id: "nope" }, fake.deps)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await unfollowWallet({ id: ID }, fake.deps)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("unfollows by chain and address, normalised, even on a chain no longer offered", async () => {
    const seen: Array<[string, string]> = [];
    const fake = fakeRepo({
      findWallet: async (chain: string, address: string) => {
        seen.push([chain, address]);
        return row({ chain, chainId: 8453, address, label: null, origin: "app", sessionId: null });
      },
    });
    expect(await unfollowWallet({ chain: "base", address: EVM }, fake.deps)).toMatchObject({ ok: true });
    expect(seen).toEqual([["base", EVM.toLowerCase()]]);
    expect(await unfollowWallet({ chain: "nowhere", address: EVM }, fake.deps)).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("reads and acknowledgements", () => {
  it("joins each wallet's newest notice and reports the limits and chains", async () => {
    const wallet = row({ chain: "solana", chainId: null, address: SOL, label: "Mine", origin: "app", sessionId: null });
    const activity: WalletActivityRow = {
      id: "22222222-2222-4222-8222-222222222222",
      walletId: ID,
      chain: "solana",
      chainId: null,
      address: SOL,
      label: "Mine",
      latest: "sig",
      count: 2,
      capped: false,
      direction: null,
      detectedAt: "2026-12-07T12:05:00.000Z",
      acknowledgedAt: null,
    };
    const fake = fakeRepo({ listWallets: async () => [wallet], listLatestActivity: async () => [activity] });
    const snapshot = await readFollowedWallets(fake.deps);
    expect(snapshot.wallets).toEqual([{ ...wallet, latestActivity: activity }]);
    expect(snapshot.limits).toEqual({ wallets: 10, labelChars: 40 });
    expect(snapshot.chains.available.length).toBeGreaterThan(0);
  });

  it("acknowledges only well-formed ids", async () => {
    const fake = fakeRepo();
    expect(await acknowledgeWalletActivity({ activityIds: [ID, "bad", ` ${ID} `] }, fake.deps)).toBe(2);
    expect(fake.acked).toEqual([[ID, ID]]);
  });
});
