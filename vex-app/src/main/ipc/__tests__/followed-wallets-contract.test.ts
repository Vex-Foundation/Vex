/**
 * The followed-wallet contract: what the engine's service and bus actually
 * produce parses with the shared DTO schemas the IPC channels and the page
 * use. A field added on one side and not the other fails here, not in the app.
 */

import { describe, expect, it, vi } from "vitest";

// The chain table reads Blockscout overrides from the config store; never the real one here.
vi.mock("@config/store.js", () => ({ loadConfig: () => ({ blockscoutBaseUrls: {} }) }));

import {
  WALLET_ACTIVITY_EVENT_TYPE as SHARED_EVENT_TYPE,
  FOLLOWED_WALLET_LABEL_MAX_CHARS,
  FOLLOWED_WALLET_LIMIT,
  WALLET_ACTIVITY_REPLAY_LIMIT,
  acknowledgeWalletActivityInputSchema,
  followWalletInputSchema,
  followWalletResultSchema,
  followedWalletRefusalReasonSchema,
  followedWalletsSnapshotSchema,
  unfollowWalletInputSchema,
  unfollowWalletResultSchema,
  walletActivityEventSchema,
} from "@shared/schemas/followed-wallets.js";
import type { FollowedWalletRow, NewFollowedWallet, WalletActivityRow } from "@vex-agent/db/repos/followed-wallets.js";
import {
  ACTIVITY_REPLAY_LIMIT,
  FOLLOWED_WALLET_REFUSAL_REASONS,
  WALLET_LABEL_MAX_CHARS,
  WALLET_LIMIT,
  followWallet,
  readFollowedWallets,
  unfollowWallet,
  type FollowedWalletServiceDeps,
} from "@vex-agent/followed-wallets/service.js";
import { listFollowableChains } from "@vex-agent/followed-wallets/chains.js";
import {
  WALLET_ACTIVITY_EVENT_TYPE,
  WalletActivityBus,
  type WalletActivityEvent,
} from "@vex-agent/followed-wallets/wallet-activity-bus.js";

const WALLET_ID = "11111111-1111-4111-8111-111111111111";
const ACTIVITY_ID = "22222222-2222-4222-8222-222222222222";
const SOL = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";

function row(input: NewFollowedWallet): FollowedWalletRow {
  return {
    id: WALLET_ID,
    chain: input.chain,
    chainId: input.chainId,
    address: input.address,
    label: input.label,
    cursor: "0x" + "a".repeat(64),
    checkedAt: "2026-12-07T12:00:00.000Z",
    readStatus: "unavailable",
    readReason: "http_429",
    origin: input.origin,
    sessionId: input.sessionId,
    createdAt: "2026-12-07T11:00:00.000Z",
  };
}

const ACTIVITY: WalletActivityRow = {
  id: ACTIVITY_ID,
  walletId: WALLET_ID,
  chain: "base",
  chainId: 8453,
  address: EVM,
  label: "Vitalik",
  latest: "0x" + "b".repeat(64),
  count: 50,
  capped: true,
  direction: "received",
  detectedAt: "2026-12-07T12:05:00.000Z",
  acknowledgedAt: null,
};

function deps(): FollowedWalletServiceDeps {
  const wallet = row({ chain: "base", chainId: 8453, address: EVM, label: "Vitalik", origin: "chat", sessionId: "s1" });
  return {
    listFollowableChains,
    repo: {
      listWallets: async () => [wallet],
      listLatestActivity: async () => [ACTIVITY],
      listUnacknowledgedActivity: async () => [ACTIVITY],
      followWallet: async (input) => ({ ok: true, wallet: row(input) }),
      unfollowWallet: async () => wallet,
      findWallet: async () => wallet,
      acknowledgeActivity: async (ids) => ids.length,
    },
  };
}

describe("followed wallets: engine and shared schemas agree", () => {
  it("keeps the limits, refusal codes and event type in step", () => {
    expect(FOLLOWED_WALLET_LIMIT).toBe(WALLET_LIMIT);
    expect(FOLLOWED_WALLET_LABEL_MAX_CHARS).toBe(WALLET_LABEL_MAX_CHARS);
    expect(WALLET_ACTIVITY_REPLAY_LIMIT).toBe(ACTIVITY_REPLAY_LIMIT);
    expect(followedWalletRefusalReasonSchema.options).toEqual([...FOLLOWED_WALLET_REFUSAL_REASONS]);
    expect(SHARED_EVENT_TYPE).toBe(WALLET_ACTIVITY_EVENT_TYPE);
  });

  it("parses the list snapshot, with the chains and the unacknowledged notices", async () => {
    const snapshot = await readFollowedWallets(deps());
    const parsed = followedWalletsSnapshotSchema.parse(snapshot);
    expect(parsed.wallets[0]?.latestActivity?.id).toBe(ACTIVITY_ID);
    expect(parsed.unacknowledged).toHaveLength(1);
    expect(parsed.chains.available.length).toBeGreaterThan(0);
    expect(parsed.chains.unavailable.length).toBeGreaterThan(0);
  });

  it("parses follow and unfollow results and refusals", async () => {
    const followed = await followWallet({ chain: "solana", address: SOL, label: "Mine", origin: "app" }, deps());
    if (!followed.ok) throw new Error(followed.message);
    expect(followWalletResultSchema.parse({ ok: true, wallet: { ...followed.wallet, latestActivity: null } })).toMatchObject({ ok: true });
    const refused = await followWallet({ chain: "bsc", address: EVM, origin: "app" }, deps());
    expect(followWalletResultSchema.parse(refused)).toMatchObject({ ok: false, reason: "unsupported_chain" });
    const unfollowed = await unfollowWallet({ id: WALLET_ID }, deps());
    if (!unfollowed.ok) throw new Error(unfollowed.message);
    expect(unfollowWalletResultSchema.parse({ ok: true, walletId: unfollowed.wallet.id })).toMatchObject({ ok: true });
  });

  it("parses what the bus emits, and isolates a throwing listener", () => {
    const bus = new WalletActivityBus();
    const seen: WalletActivityEvent[] = [];
    bus.subscribe(() => {
      throw new Error("bad listener");
    });
    const unsubscribe = bus.subscribe((event) => seen.push(event));
    const { id, acknowledgedAt: _ack, ...rest } = ACTIVITY;
    bus.emit({ type: WALLET_ACTIVITY_EVENT_TYPE, activityId: id, ...rest });
    expect(seen).toHaveLength(1);
    expect(walletActivityEventSchema.parse(seen[0])).toMatchObject({ count: 50, capped: true, direction: "received" });
    unsubscribe();
    unsubscribe();
    expect(bus.size()).toBe(1);
  });

  it("refuses inputs the channels must never pass", () => {
    expect(followWalletInputSchema.safeParse({ chain: "base", address: EVM, extra: 1 }).success).toBe(false);
    expect(followWalletInputSchema.safeParse({ chain: "", address: EVM }).success).toBe(false);
    expect(unfollowWalletInputSchema.safeParse({ walletId: "nope" }).success).toBe(false);
    expect(acknowledgeWalletActivityInputSchema.safeParse({ activityIds: [] }).success).toBe(false);
    expect(walletActivityEventSchema.safeParse({ type: WALLET_ACTIVITY_EVENT_TYPE }).success).toBe(false);
  });
});
