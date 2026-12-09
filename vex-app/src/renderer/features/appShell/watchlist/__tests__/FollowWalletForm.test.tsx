/**
 * The follow form on its own: a call that rejects frees the form and says so,
 * an IPC error shows its message, a refusal shows its sentence, and a success
 * empties the fields. `window.vex.followedWallets` is a fake.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FOLLOW_THROWN, FollowWalletForm } from "../FollowWalletForm.js";

const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";

const followedWallets = { follow: vi.fn() };

function renderForm(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FollowWalletForm
        available={[{ chain: "base", chainId: 8453, name: "Base", family: "evm", source: "blockscout" }]}
        unavailable={[]}
        full={false}
        labelChars={40}
      />
    </QueryClientProvider>,
  );
}

function submitAddress(): HTMLElement {
  fireEvent.change(screen.getByTestId("follow-wallet-address"), { target: { value: EVM } });
  const key = screen.getByRole("button", { name: "Follow wallet" });
  fireEvent.click(key);
  return key;
}

beforeEach(() => {
  followedWallets.follow.mockReset();
  Object.defineProperty(window, "vex", { value: { followedWallets }, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
});

describe("FollowWalletForm", () => {
  it("re-enables the form and says so when the call rejects, keeping the address", async () => {
    followedWallets.follow.mockRejectedValue(new Error("bridge gone"));
    renderForm();
    submitAddress();
    const line = await screen.findByTestId("follow-wallet-refusal");
    expect(line.getAttribute("role")).toBe("alert");
    expect(line.textContent).toBe(FOLLOW_THROWN);
    expect(line.querySelector("[data-s='error']")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Follow wallet" })).toHaveProperty("disabled", false);
    expect((screen.getByTestId("follow-wallet-address") as HTMLInputElement).value).toBe(EVM);
  });

  it("shows an IPC error by its message", async () => {
    followedWallets.follow.mockResolvedValue({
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
    renderForm();
    submitAddress();
    expect((await screen.findByTestId("follow-wallet-refusal")).textContent).toBe("The wallet store could not be reached.");
  });

  it("shows a refusal by its sentence", async () => {
    followedWallets.follow.mockResolvedValue({
      ok: true,
      data: { ok: false, reason: "already_followed", message: "You already follow that wallet on Base." },
    });
    renderForm();
    submitAddress();
    expect((await screen.findByTestId("follow-wallet-refusal")).textContent).toBe("You already follow that wallet on Base.");
  });

  it("empties the fields after a follow that goes through", async () => {
    followedWallets.follow.mockResolvedValue({ ok: true, data: { ok: true, wallet: {} } });
    renderForm();
    submitAddress();
    await waitFor(() => expect((screen.getByTestId("follow-wallet-address") as HTMLInputElement).value).toBe(""));
    expect(screen.queryByTestId("follow-wallet-refusal")).toBeNull();
  });
});
