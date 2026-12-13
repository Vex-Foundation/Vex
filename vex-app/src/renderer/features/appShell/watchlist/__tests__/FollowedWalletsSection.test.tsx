/**
 * The Watchlist page's Followed wallets section: a row per wallet with its
 * status, its last activity linked to the explorer and Unfollow; a form that
 * offers only the chains that work and lists the rest with their reasons; a
 * refusal shown by name; and the privacy line. `window.vex.followedWallets`
 * is a fake.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FollowedWalletDto, FollowedWalletsSnapshotDto } from "@shared/schemas/followed-wallets.js";
import { FOLLOWED_WALLETS_PRIVACY, FollowedWalletsSection } from "../FollowedWalletsSection.js";

const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const HASH = "0x" + "b".repeat(64);
const NOW = "2026-12-07T12:05:00.000Z";
const WALLET_ID = "11111111-1111-4111-8111-111111111111";

const WALLET: FollowedWalletDto = {
  id: WALLET_ID,
  chain: "base",
  chainId: 8453,
  address: EVM,
  label: "Vitalik",
  cursor: HASH,
  checkedAt: NOW,
  readStatus: "ok",
  readReason: null,
  origin: "app",
  sessionId: null,
  createdAt: NOW,
  latestActivity: {
    id: "22222222-2222-4222-8222-222222222222",
    walletId: WALLET_ID,
    chain: "base",
    chainId: 8453,
    address: EVM,
    label: "Vitalik",
    latest: HASH,
    count: 3,
    capped: false,
    direction: "received",
    detectedAt: NOW,
    acknowledgedAt: null,
  },
};

const SNAPSHOT: FollowedWalletsSnapshotDto = {
  wallets: [WALLET],
  chains: {
    available: [
      { chain: "solana", chainId: null, name: "Solana", family: "solana", source: "solana_rpc" },
      { chain: "base", chainId: 8453, name: "Base", family: "evm", source: "blockscout" },
    ],
    unavailable: [
      {
        chain: "bsc",
        chainId: 56,
        name: "BNB Chain",
        reason: "no_keyless_source",
        message: "Vex has no free transaction source for BNB Chain.",
      },
    ],
  },
  limits: { wallets: 10, labelChars: 40 },
  unacknowledged: [],
};

const followedWallets = {
  list: vi.fn(),
  follow: vi.fn(),
  unfollow: vi.fn(),
  acknowledgeActivity: vi.fn(),
  onActivity: vi.fn(() => () => undefined),
};

function renderSection(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FollowedWalletsSection />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const fn of [followedWallets.list, followedWallets.follow, followedWallets.unfollow]) fn.mockReset();
  followedWallets.list.mockResolvedValue({ ok: true, data: SNAPSHOT });
  Object.defineProperty(window, "vex", { value: { followedWallets }, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
});

describe("FollowedWalletsSection", () => {
  it("shows each wallet with its status, its last activity linked to the explorer, and the count", async () => {
    renderSection();
    const row = await screen.findByTestId("followed-wallet-row");
    expect(within(row).getByText("Vitalik")).toBeTruthy();
    expect(within(row).getByText("Checked")).toBeTruthy();
    expect(within(row).getByTestId("followed-wallet-activity").textContent).toContain(
      "Vitalik on Base: 3 new transactions, the newest received.",
    );
    expect(within(row).getByRole("link", { name: "View the newest" }).getAttribute("href")).toBe(
      `https://basescan.org/tx/${HASH}`,
    );
    expect(screen.getByTestId("followed-wallets-counts").textContent).toBe("1 of 10");
  });

  it("unfollows by id", async () => {
    followedWallets.unfollow.mockResolvedValue({ ok: true, data: { ok: true, walletId: WALLET_ID } });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Unfollow" }));
    await waitFor(() => expect(followedWallets.unfollow).toHaveBeenCalledWith({ walletId: WALLET_ID }));
  });

  it("shows an Unfollow refusal under the row and keeps the row", async () => {
    followedWallets.unfollow.mockResolvedValue({
      ok: true,
      data: { ok: false, reason: "not_found", message: "That wallet is not followed." },
    });
    renderSection();
    const row = await screen.findByTestId("followed-wallet-row");
    fireEvent.click(within(row).getByRole("button", { name: "Unfollow" }));
    const line = await within(row).findByTestId("followed-wallet-error");
    expect(line.getAttribute("role")).toBe("alert");
    expect(line.textContent).toBe("That wallet is not followed.");
    expect(within(row).getByRole("button", { name: "Unfollow" })).toHaveProperty("disabled", false);
    expect(followedWallets.list).toHaveBeenCalledTimes(1);
  });

  it("re-enables Unfollow and says so when the call rejects", async () => {
    followedWallets.unfollow.mockRejectedValue(new Error("bridge gone"));
    renderSection();
    const key = await screen.findByRole("button", { name: "Unfollow" });
    fireEvent.click(key);
    expect(key).toHaveProperty("disabled", true);
    expect((await screen.findByTestId("followed-wallet-error")).textContent).toBe("Couldn't unfollow Vitalik. Try again.");
    expect(key).toHaveProperty("disabled", false);
  });

  it("folds the follow form behind + Follow a wallet, and opens and closes it in place", async () => {
    renderSection();
    const key = await screen.findByRole("button", { name: "Follow a wallet" });
    expect(key.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("follow-wallet-address")).toBeNull();
    fireEvent.click(key);
    expect(key.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("follow-wallet-address")).toBeTruthy();
    fireEvent.click(key);
    expect(screen.queryByTestId("follow-wallet-address")).toBeNull();
  });

  it("offers only the available chains and lists the others with their reasons, inside the fold", async () => {
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Follow a wallet" }));
    const unavailable = await screen.findByTestId("follow-wallet-unavailable");
    expect(unavailable.textContent).toContain("BNB Chain: Vex has no free transaction source for BNB Chain.");
  });

  it("follows with the chosen chain, the address and the label, and shows a refusal by name", async () => {
    followedWallets.follow.mockResolvedValue({
      ok: true,
      data: { ok: false, reason: "invalid_address", message: "That is not a Solana address." },
    });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Follow a wallet" }));
    fireEvent.change(screen.getByTestId("follow-wallet-address"), { target: { value: "  nope  " } });
    fireEvent.change(screen.getByTestId("follow-wallet-label"), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Follow wallet" }));
    expect((await screen.findByTestId("follow-wallet-refusal")).textContent).toBe("That is not a Solana address.");
    expect(followedWallets.follow).toHaveBeenCalledWith({ chain: "solana", address: "nope", label: "Mine" });
  });

  it("leaves the privacy words to the page's How this works, and says where an address goes", async () => {
    renderSection();
    await screen.findByTestId("followed-wallet-row");
    expect(screen.queryByTestId("followed-wallets-privacy")).toBeNull();
    expect(FOLLOWED_WALLETS_PRIVACY).toContain("only with that chain's own explorer or RPC");
    expect(FOLLOWED_WALLETS_PRIVACY).toContain("never signs, sends or approves");
  });

  it("stands its first read as the word over cover rows", () => {
    followedWallets.list.mockReturnValue(new Promise(() => undefined));
    renderSection();
    const status = screen.getByRole("status", { name: "Reading your followed wallets…" });
    expect(status.querySelectorAll("[data-vex-cover-rows] > li")).toHaveLength(2);
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("says a failed read with its message and reads again on Retry", async () => {
    followedWallets.list.mockResolvedValue({
      ok: false,
      error: {
        code: "internal.unexpected",
        domain: "followedWallets",
        message: "The wallet store could not be reached.",
        retryable: true,
        userActionable: false,
        redacted: true,
        correlationId: "11111111-1111-4111-8111-111111111111",
      },
    });
    renderSection();
    const block = await screen.findByRole("alert");
    expect(block.textContent).toContain("Couldn't load your followed wallets.");
    expect(block.textContent).toContain("The wallet store could not be reached.");
    followedWallets.list.mockResolvedValue({ ok: true, data: SNAPSHOT });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("followed-wallet-row")).toBeTruthy();
    expect(followedWallets.list).toHaveBeenCalledTimes(2);
  });

  it("offers Retry when the read itself rejects", async () => {
    followedWallets.list.mockRejectedValue(new Error("bridge gone"));
    renderSection();
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load your followed wallets.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("renders nothing without the bridge", () => {
    Reflect.deleteProperty(window, "vex");
    Object.defineProperty(window, "vex", { value: {}, configurable: true, writable: true });
    renderSection();
    expect(screen.queryByTestId("followed-wallets")).toBeNull();
  });
});
