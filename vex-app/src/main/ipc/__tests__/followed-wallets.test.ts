/**
 * vex.followedWallets.* handlers: each waits for the engine database, calls
 * the one engine service, returns a refusal as a VALUE, and maps a failure to
 * reach the database to `internal.unexpected` in the `followedWallets` domain.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FollowedWalletsSnapshotDto } from "@shared/schemas/followed-wallets.js";
import { createTestWebContents, createTrustedSender, type TestIpcEvent } from "./test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;
const handlers = vi.hoisted(() => new Map<string, Handler>());
const mocks = vi.hoisted(() => ({
  whenEngineDbReady: vi.fn(),
  readFollowedWallets: vi.fn(),
  followWallet: vi.fn(),
  unfollowWallet: vi.fn(),
  acknowledgeWalletActivity: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
  app: { isPackaged: true },
}));
vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../database/engine-db-readiness.js", () => ({
  whenEngineDbReady: (...args: unknown[]) => mocks.whenEngineDbReady(...args),
}));
vi.mock("@vex-agent/followed-wallets/service.js", () => ({
  readFollowedWallets: (...args: unknown[]) => mocks.readFollowedWallets(...args),
  followWallet: (...args: unknown[]) => mocks.followWallet(...args),
  unfollowWallet: (...args: unknown[]) => mocks.unfollowWallet(...args),
  acknowledgeWalletActivity: (...args: unknown[]) => mocks.acknowledgeWalletActivity(...args),
}));

const { registerFollowedWalletsHandlers } = await import("../followed-wallets.js");
const { CH } = await import("@shared/ipc/channels.js");

const sender = createTrustedSender({ sender: createTestWebContents() });
const REQUEST_ID = "00000000-0000-4000-8000-000000000f05";
const WALLET_ID = "11111111-1111-4111-8111-111111111111";
const ACTIVITY_ID = "22222222-2222-4222-8222-222222222222";
const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const NOW = "2026-12-07T12:00:00.000Z";

type CallResult = {
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: { readonly code: string; readonly domain: string };
};

async function call(channel: string, payload: unknown): Promise<CallResult> {
  const handler = handlers.get(channel);
  if (handler === undefined) throw new Error(`Handler not registered: ${channel}`);
  return (await handler(sender, { requestId: REQUEST_ID, payload })) as CallResult;
}

const WALLET = {
  id: WALLET_ID,
  chain: "base",
  chainId: 8453,
  address: EVM,
  label: "Vitalik",
  cursor: null,
  checkedAt: null,
  readStatus: "pending" as const,
  readReason: null,
  origin: "app" as const,
  sessionId: null,
  createdAt: NOW,
};

const SNAPSHOT: FollowedWalletsSnapshotDto = {
  wallets: [{ ...WALLET, latestActivity: null }],
  chains: {
    available: [{ chain: "base", chainId: 8453, name: "Base", family: "evm", source: "blockscout" }],
    unavailable: [{ chain: "bsc", chainId: 56, name: "BSC", reason: "no_keyless_source", message: "Vex has no free transaction source for BSC." }],
  },
  limits: { wallets: 10, labelChars: 40 },
  unacknowledged: [],
};

beforeEach(() => {
  handlers.clear();
  vi.clearAllMocks();
  mocks.whenEngineDbReady.mockResolvedValue(undefined);
  registerFollowedWalletsHandlers();
});

describe("vex.followedWallets", () => {
  it("lists the snapshot after the engine database is ready", async () => {
    mocks.readFollowedWallets.mockResolvedValue(SNAPSHOT);
    const result = await call(CH.followedWallets.list, {});
    expect(mocks.whenEngineDbReady).toHaveBeenCalled();
    expect(result).toEqual({ ok: true, data: SNAPSHOT });
  });

  it("follows from the page with origin app and no session", async () => {
    mocks.followWallet.mockResolvedValue({ ok: true, wallet: WALLET });
    const result = await call(CH.followedWallets.follow, { chain: "base", address: EVM, label: "Vitalik" });
    expect(mocks.followWallet).toHaveBeenCalledWith({ chain: "base", address: EVM, label: "Vitalik", origin: "app" });
    expect(result).toEqual({ ok: true, data: { ok: true, wallet: { ...WALLET, latestActivity: null } } });
  });

  it("returns a refusal as a value", async () => {
    const refusal = { ok: false, reason: "wallet_limit", message: "At most 10 wallets can be followed." };
    mocks.followWallet.mockResolvedValue(refusal);
    expect(await call(CH.followedWallets.follow, { chain: "base", address: EVM })).toEqual({ ok: true, data: refusal });
  });

  it("unfollows by id", async () => {
    mocks.unfollowWallet.mockResolvedValue({ ok: true, wallet: WALLET });
    expect(await call(CH.followedWallets.unfollow, { walletId: WALLET_ID })).toEqual({
      ok: true,
      data: { ok: true, walletId: WALLET_ID },
    });
    expect(mocks.unfollowWallet).toHaveBeenCalledWith({ id: WALLET_ID });
  });

  it("acknowledges notices", async () => {
    mocks.acknowledgeWalletActivity.mockResolvedValue(1);
    expect(await call(CH.followedWallets.acknowledgeActivity, { activityIds: [ACTIVITY_ID] })).toEqual({
      ok: true,
      data: { ok: true, acknowledged: 1 },
    });
  });

  it("refuses a malformed payload before the service is touched", async () => {
    const result = await call(CH.followedWallets.unfollow, { walletId: "nope" });
    expect(result.ok).toBe(false);
    expect(mocks.unfollowWallet).not.toHaveBeenCalled();
  });

  it("maps an unreachable database to internal.unexpected in its own domain", async () => {
    mocks.whenEngineDbReady.mockRejectedValue(new Error("db down"));
    const result = await call(CH.followedWallets.list, {});
    expect(result).toMatchObject({ ok: false, error: { code: "internal.unexpected", domain: "followedWallets" } });
  });
});
