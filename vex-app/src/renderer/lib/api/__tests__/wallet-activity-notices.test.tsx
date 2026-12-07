/**
 * `useWalletActivityNotices`: unacknowledged notices are shown once on mount,
 * a pushed notice raises and refreshes the list, and a user close
 * acknowledges it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { JSX } from "react";
import type { WalletActivityDto, WalletActivityEventDto } from "@shared/schemas/followed-wallets.js";
import { notifications } from "../../notifications/index.js";
import { useWalletActivityNotices } from "../followed-wallets.js";

const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const SOL = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const NOW = "2026-12-07T12:05:00.000Z";
const WALLET = "11111111-1111-4111-8111-111111111111";
const STORED = "22222222-2222-4222-8222-222222222222";
const PUSHED = "33333333-3333-4333-8333-333333333333";

function stored(): WalletActivityDto {
  return {
    id: STORED,
    walletId: WALLET,
    chain: "base",
    chainId: 8453,
    address: EVM,
    label: "Vitalik",
    latest: "0x" + "b".repeat(64),
    count: 3,
    capped: false,
    direction: "received",
    detectedAt: NOW,
    acknowledgedAt: null,
  };
}

let pushed: ((event: WalletActivityEventDto) => void) | null = null;
const followedWallets = {
  list: vi.fn(),
  acknowledgeActivity: vi.fn(async () => ({ ok: true, data: { ok: true, acknowledged: 1 } })),
  onActivity: vi.fn((cb: (event: WalletActivityEventDto) => void) => {
    pushed = cb;
    return () => {
      pushed = null;
    };
  }),
};

function Host(): JSX.Element {
  useWalletActivityNotices();
  return <div />;
}

function mount(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Host />
    </QueryClientProvider>,
  );
}

function walletNotices() {
  return notifications.getSnapshot().items.filter((n) => n.source === "followedWallets.activity");
}

beforeEach(() => {
  notifications.reset();
  followedWallets.list.mockReset();
  followedWallets.acknowledgeActivity.mockClear();
  followedWallets.list.mockResolvedValue({
    ok: true,
    data: {
      wallets: [],
      chains: { available: [], unavailable: [] },
      limits: { wallets: 10, labelChars: 40 },
      unacknowledged: [stored()],
    },
  });
  Object.defineProperty(window, "vex", { value: { followedWallets }, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
});

describe("useWalletActivityNotices", () => {
  it("replays the unacknowledged notices on mount", async () => {
    mount();
    await waitFor(() => expect(walletNotices()).toHaveLength(1));
    expect(walletNotices()[0]?.message).toBe("Vitalik on Base: 3 new transactions, the newest received.");
    expect(walletNotices()[0]?.actions.map((a) => a.label)).toEqual(["Open watchlist"]);
  });

  it("raises a pushed notice and acknowledges it when the user closes it", async () => {
    mount();
    await waitFor(() => expect(pushed).not.toBeNull());
    pushed?.({
      type: "engine.followed_wallets.activity",
      activityId: PUSHED,
      walletId: WALLET,
      chain: "solana",
      chainId: null,
      address: SOL,
      label: null,
      latest: "sig",
      count: 50,
      capped: true,
      direction: null,
      detectedAt: NOW,
    });
    const notice = walletNotices().find((n) => n.message === "9WzDXw...AWWM on Solana: 50+ new transactions.");
    expect(notice).toBeDefined();
    if (notice === undefined) return;
    notifications.close(notice.id, "user");
    await waitFor(() => expect(followedWallets.acknowledgeActivity).toHaveBeenCalledWith({ activityIds: [PUSHED] }));
  });
});
