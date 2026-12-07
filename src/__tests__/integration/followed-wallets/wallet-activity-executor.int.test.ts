/**
 * Integration: the followed-wallet activity tick against real Postgres. The
 * readers are faked (the network is not this lane's business) except for the
 * opt-in live Solana leg, which reads the public mainnet-beta RPC.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// The chain table reads Blockscout overrides from the config store; never the real one here.
vi.mock("@config/store.js", () => ({ loadConfig: () => ({ blockscoutBaseUrls: {} }) }));

import { closePool, execute } from "@vex-agent/db/client.js";
import * as repo from "@vex-agent/db/repos/followed-wallets.js";
import { followableChain } from "@vex-agent/followed-wallets/chains.js";
import { createSolanaSignaturesReader } from "@vex-agent/followed-wallets/solana-signatures.js";
import type { WalletActivityEvent } from "@vex-agent/followed-wallets/wallet-activity-bus.js";
import {
  runWalletActivityTick,
  solanaPageReader,
  type WalletActivityExecutorDeps,
  type WalletPageRead,
} from "@vex-agent/followed-wallets/wallet-activity-executor.js";
import { confirmSolanaMainnetGenesis, solanaRpcCall } from "@vex-agent/sync/solana-rpc-safety.js";

const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";

function page(hashes: readonly string[], hasMore = false): WalletPageRead {
  return {
    ok: true,
    page: { items: hashes.map((id) => ({ id, pending: false, direction: "sent" as const })), hasMore, boundedByCursor: false },
  };
}

function deps(
  readEvm: WalletActivityExecutorDeps["readEvm"],
  events: WalletActivityEvent[],
  readSolana: WalletActivityExecutorDeps["readSolana"] = async () => ({ ok: false, reason: "rpc_error" }),
): WalletActivityExecutorDeps {
  return {
    listDue: repo.listDue,
    recordRead: repo.recordRead,
    chainOf: followableChain,
    readEvm,
    readSolana,
    emit: (event) => events.push({ type: "engine.followed_wallets.activity", ...event }),
    now: () => new Date(),
  };
}

async function followBase(): Promise<repo.FollowedWalletRow> {
  const result = await repo.followWallet(
    { chain: "base", chainId: 8453, address: EVM, label: "Vitalik", origin: "app", sessionId: null },
    10,
  );
  if (!result.ok) throw new Error(result.reason);
  return result.wallet;
}

beforeEach(async () => {
  await execute("DELETE FROM followed_wallets");
});

afterAll(async () => {
  await execute("DELETE FROM followed_wallets");
  await closePool();
});

describe("runWalletActivityTick on real Postgres", () => {
  it("stores the cursor silently on the first read, then announces a count once", async () => {
    const wallet = await followBase();
    const events: WalletActivityEvent[] = [];
    let current = page(["0xc", "0xb", "0xa"]);
    const d = deps(async () => current, events);

    expect(await runWalletActivityTick(d)).toMatchObject({ read: 1, announced: 0 });
    expect(await repo.getWallet(wallet.id)).toMatchObject({ cursor: "0xc", readStatus: "ok" });

    current = page(["0xe", "0xd", "0xc", "0xb"]);
    expect(await runWalletActivityTick(d)).toMatchObject({ read: 1, announced: 1 });
    expect(events).toEqual([expect.objectContaining({ walletId: wallet.id, latest: "0xe", count: 2, direction: "sent" })]);
    const unacked = await repo.listUnacknowledgedActivity(10);
    expect(unacked.map((a) => [a.id, a.count])).toEqual([[events[0]?.activityId, 2]]);

    // The same page again is unchanged: no second notice.
    expect(await runWalletActivityTick(d)).toMatchObject({ announced: 0 });
    expect(events).toHaveLength(1);
  });

  it("announces nothing when another writer moved the cursor during the read", async () => {
    const wallet = await followBase();
    await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "0xa", activity: null }, new Date());
    const events: WalletActivityEvent[] = [];
    const d = deps(async () => {
      // Another pass wins while this one reads.
      await repo.recordRead(wallet.id, "0xa", { kind: "ok", cursor: "0xb", activity: { latest: "0xb", count: 1, capped: false, direction: "sent" } }, new Date());
      return page(["0xc", "0xb", "0xa"]);
    }, events);
    expect(await runWalletActivityTick(d)).toMatchObject({ lostRaces: 1, announced: 0 });
    expect(events).toEqual([]);
    expect((await repo.getWallet(wallet.id))?.cursor).toBe("0xb");
  });

  it("marks a failed read unavailable and keeps the cursor", async () => {
    const wallet = await followBase();
    await repo.recordRead(wallet.id, null, { kind: "ok", cursor: "0xa", activity: null }, new Date());
    const d = deps(async () => ({ ok: false, reason: "cloudflare_challenge" }), []);
    expect(await runWalletActivityTick(d)).toMatchObject({ unavailable: 1 });
    expect(await repo.getWallet(wallet.id)).toMatchObject({ cursor: "0xa", readStatus: "unavailable", readReason: "cloudflare_challenge" });
  });
});

const RUN_LIVE = process.env.VEX_FOLLOWED_WALLETS_LIVE === "1";
const describeLive = RUN_LIVE ? describe : describe.skip;
const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
// A well-known public wallet (Anatoly Yakovenko's published toly.sol), never a user's own.
const PUBLIC_SOLANA_WALLET = "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY";

describeLive("runWalletActivityTick, live Solana leg", () => {
  it("stores a real cursor on the first read and finds nothing new on the next", async () => {
    const followed = await repo.followWallet(
      { chain: "solana", chainId: null, address: PUBLIC_SOLANA_WALLET, label: null, origin: "app", sessionId: null },
      10,
    );
    if (!followed.ok) throw new Error(followed.reason);
    const reader = createSolanaSignaturesReader({
      resolveRpcUrl: () => PUBLIC_RPC,
      confirmGenesis: confirmSolanaMainnetGenesis,
      call: solanaRpcCall,
    });
    const events: WalletActivityEvent[] = [];
    const d = deps(async () => ({ ok: false, reason: "unused" }), events, solanaPageReader(reader));
    expect(await runWalletActivityTick(d)).toMatchObject({ read: 1, announced: 0 });
    const after = await repo.getWallet(followed.wallet.id);
    expect(after?.cursor).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/);
    console.log(`live leg: cursor ${after?.cursor}`);
    const second = await runWalletActivityTick(d);
    expect(second.read).toBe(1);
    // A real wallet may act between the two reads; anything new is one notice at most.
    expect(second.announced).toBeLessThanOrEqual(1);
  }, 60_000);
});
