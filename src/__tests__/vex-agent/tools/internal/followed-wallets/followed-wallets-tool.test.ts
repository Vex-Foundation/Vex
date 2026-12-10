/**
 * FollowedWallets: the chat tool over the followed-wallets service.
 *
 * Pins: every action reaches the service with exactly what the model said, a
 * chat follow carries `origin: 'chat'` and the session, a refusal comes back
 * as one sentence naming its reason, `list` reports itself as a read, and a
 * malformed call is refused before the service is touched.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { InternalToolContext } from "@vex-agent/tools/internal/types.js";
import { TOOLS } from "@vex-agent/tools/registry/lookup.js";

const mockRead = vi.fn();
const mockFollow = vi.fn();
const mockUnfollow = vi.fn();
vi.mock("@vex-agent/followed-wallets/service.js", () => ({
  readFollowedWallets: (...a: unknown[]) => mockRead(...a),
  followWallet: (...a: unknown[]) => mockFollow(...a),
  unfollowWallet: (...a: unknown[]) => mockUnfollow(...a),
}));

const { handleFollowedWallets } = await import("@vex-agent/tools/internal/followed-wallets/followed-wallets.js");

const SESSION = "session-1";
const context: InternalToolContext = { sessionId: SESSION } as InternalToolContext;
const EVM = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("FollowedWallets", () => {
  it("lists wallets, chains and limits, without the replay list, as a read", async () => {
    mockRead.mockResolvedValue({ wallets: [], chains: { available: [], unavailable: [] }, limits: { wallets: 10, labelChars: 40 }, unacknowledged: [] });
    const result = await handleFollowedWallets({ action: "list" }, context);
    expect(result.success).toBe(true);
    expect(result.actionKind).toBe("read");
    expect(JSON.parse(result.output)).toEqual({ wallets: [], chains: { available: [], unavailable: [] }, limits: { wallets: 10, labelChars: 40 } });
  });

  it("follows with origin chat and the session, and the user's label", async () => {
    mockFollow.mockResolvedValue({ ok: true, wallet: { id: "w1", chain: "base" } });
    const result = await handleFollowedWallets({ action: "follow", chain: "base", address: EVM, label: "Vitalik" }, context);
    expect(mockFollow).toHaveBeenCalledWith({ chain: "base", address: EVM, label: "Vitalik", origin: "chat", sessionId: SESSION });
    expect(result.success).toBe(true);
    expect(JSON.parse(result.output)).toEqual({ wallet: { id: "w1", chain: "base" } });
  });

  it("unfollows by chain and address", async () => {
    mockUnfollow.mockResolvedValue({ ok: true, wallet: { id: "w1" } });
    const result = await handleFollowedWallets({ action: "unfollow", chain: "solana", address: "abc" }, context);
    expect(mockUnfollow).toHaveBeenCalledWith({ chain: "solana", address: "abc", origin: "chat" });
    expect(JSON.parse(result.output)).toEqual({ walletId: "w1" });
  });

  it("returns a refusal as one sentence naming its reason", async () => {
    mockFollow.mockResolvedValue({ ok: false, reason: "wallet_limit", message: "At most 10 wallets can be followed." });
    const result = await handleFollowedWallets({ action: "follow", chain: "base", address: EVM }, context);
    expect(result.success).toBe(false);
    expect(result.output).toBe("FollowedWallets: wallet_limit. At most 10 wallets can be followed.");
  });

  it("refuses a malformed call before the service is touched", async () => {
    for (const params of [{}, { action: "trade" }, { action: "follow", chain: "base" }, { action: "list", amount: "1" }]) {
      const result = await handleFollowedWallets(params, context);
      expect(result.success).toBe(false);
      expect(result.output).toMatch(/^FollowedWallets: /);
    }
    expect(mockFollow).not.toHaveBeenCalled();
    expect(mockRead).not.toHaveBeenCalled();
  });

  it("is a local write with no card, hidden in mission setup and mission runs, with the own-words and privacy rules", () => {
    const def = TOOLS.find((t) => t.name === "FollowedWallets");
    expect(def).toMatchObject({ kind: "internal", mutating: false, actionKind: "local_write" });
    expect(def?.visibility).toEqual({ hiddenInMissionSetup: true, hiddenInMissionRun: true });
    expect(def?.description).toContain("NO card");
    expect(def?.description).toContain("user's own words");
    expect(def?.description).toContain("only to its chain's explorer or RPC");
  });
});
