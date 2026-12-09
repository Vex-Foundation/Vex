/**
 * `useWalletActivityNotices`: unacknowledged activity is shown once on mount,
 * a pushed event raises its notice and refreshes the list, a user close
 * acknowledges it, and on the Watchlist no toast is raised: the activity is
 * acknowledged and its sentence said politely.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { JSX } from "react";
import type { WalletActivityEventDto } from "@shared/schemas/followed-wallets.js";
import { notifications } from "../../notifications/index.js";
import { useUiStore } from "../../../stores/uiStore.js";
import { listenWatchlistAnnouncements } from "../alerts.js";
import { useWalletActivityNotices } from "../followed-wallets.js";

const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const HASH = "0x" + "b".repeat(64);
const NOW = "2026-12-07T12:05:00.000Z";
const WALLET_ID = "11111111-1111-4111-8111-111111111111";
const STORED = "22222222-2222-4222-8222-222222222222";
const PUSHED = "33333333-3333-4333-8333-333333333333";

const EVENT: WalletActivityEventDto = {
  type: "engine.followed_wallets.activity",
  activityId: PUSHED,
  walletId: WALLET_ID,
  chain: "base",
  chainId: 8453,
  address: EVM,
  label: "Vitalik",
  latest: HASH,
  count: 2,
  capped: false,
  direction: "sent",
  detectedAt: NOW,
};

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

function mount(): QueryClient {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Host />
    </QueryClientProvider>,
  );
  return client;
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
      unacknowledged: [
        {
          id: STORED,
          walletId: WALLET_ID,
          chain: "base",
          chainId: 8453,
          address: EVM,
          label: "Vitalik",
          latest: HASH,
          count: 1,
          capped: false,
          direction: "received",
          detectedAt: NOW,
          acknowledgedAt: null,
        },
      ],
    },
  });
  Object.defineProperty(window, "vex", { value: { followedWallets }, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
  useUiStore.getState().setShellRoute({ kind: "none" });
  Reflect.deleteProperty(window, "vex");
});

describe("useWalletActivityNotices", () => {
  it("replays stored activity, raises a pushed one, and acknowledges it when the user closes it", async () => {
    mount();
    await waitFor(() => expect(walletNotices()).toHaveLength(1));
    expect(walletNotices()[0]?.actions.map((a) => a.label)).toEqual(["Open watchlist"]);
    pushed?.(EVENT);
    const notice = walletNotices().find((n) => n.message.includes("2 new transactions"));
    expect(notice).toBeDefined();
    if (notice === undefined) return;
    notifications.close(notice.id, "user");
    await waitFor(() =>
      expect(followedWallets.acknowledgeActivity).toHaveBeenCalledWith({ activityIds: [PUSHED] }),
    );
  });

  it("on the Watchlist raises no toast: it acknowledges, refreshes and says the sentence politely", async () => {
    const said: string[] = [];
    const stop = listenWatchlistAnnouncements((text) => said.push(text));
    const client = mount();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await waitFor(() => expect(walletNotices()).toHaveLength(1));
    useUiStore.getState().setShellRoute({ kind: "watchlist", origin: null });
    pushed?.(EVENT);
    expect(walletNotices()).toHaveLength(1);
    expect(followedWallets.acknowledgeActivity).toHaveBeenCalledWith({ activityIds: [PUSHED] });
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("Vitalik on Base: 2 new transactions");
    expect(invalidate).toHaveBeenCalled();
    stop();
  });
});
