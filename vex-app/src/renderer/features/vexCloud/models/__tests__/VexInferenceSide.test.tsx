/**
 * Settings > Models, the Vex Inference side, against a mocked
 * `window.vex.vexCloud` and `window.vex.onboarding` bridge (fake data only).
 *
 * Pinned: signed out is the sign-in consent, which signs with exactly the
 * listed wallets; signed in draws the connected bar, the balance card with
 * Spendable now (Available plus the credit not final yet) and its rows in VEX
 * and dollars; a preset only fills the amount (nothing is prepared or
 * signed); TOP UP prepares the typed amount and opens the EXISTING approval
 * card, Reject first, where one Approve press sends nothing; Withdraw,
 * Cashback, Auto top-up and History are reachable; the low-balance line;
 * the provider block says whether chats run on Vex Inference.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VexCloudAccount } from "@shared/schemas/vex-cloud.js";
import type { VexCloudDepositProposal } from "@shared/schemas/vex-cloud-funding.js";
import { VexInferenceSide } from "../VexInferenceSide.js";
import { FINALIZE_DETAIL, QUICK_TOP_UP_TITLE } from "../QuickTopUpForm.js";
import { useUnresolvedWithdrawals } from "../../funding/unresolved-withdrawals.js";

const W1 = "0x1111111111111111111111111111111111111111";
const W2 = "0x2222222222222222222222222222222222222222";
const DEPOSIT = "0x00000000000000000000000000000000000D3905";
const E18 = 10n ** 18n;
const NOW = "2026-10-21T12:00:00.000Z";

function amount(wei: bigint, usd: string | null) {
  return { wei: wei.toString(), decimals: 18 as const, symbol: "VEX" as const, usdMicroEstimate: usd };
}

function account(overrides: Partial<VexCloudAccount> = {}): VexCloudAccount {
  return {
    accountId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    paused: false,
    wallets: [{ address: W1, linkedAt: NOW }],
    balances: {
      available: amount(20_000n * E18, "20000000"),
      provisional: amount(1_000n * E18, "1000000"),
      reserved: amount(250n * E18, "250000"),
      pendingWithdrawal: amount(0n, "0"),
      claimable: amount(0n, "0"),
      cashbackPending: null,
    },
    withdrawable: amount(10_000n * E18, "10000000"),
    depositAddress: DEPOSIT,
    limits: {
      minDepositMicroUsd: "5000000",
      minWithdrawMicroUsd: "5000000",
      provisionalCapMicroUsd: "25000000",
      withdrawDailyLimitMicroUsd: "500000000",
      withdrawDailyRemainingWei: null,
    },
    rate: {
      available: true,
      source: "twap",
      observedAt: NOW,
      ageSeconds: 30,
      vexWeiPerMicroUsd: "1000000000000000",
      validUntil: "2026-10-21T12:10:00.000Z",
    },
    readAt: NOW,
    ...overrides,
  };
}

function signedIn(overrides: Partial<VexCloudAccount> = {}) {
  return {
    ok: true as const,
    data: {
      state: "signed_in" as const,
      account: account(overrides),
      localWallets: [W1, W2],
      depositPin: { state: "matches" as const, address: DEPOSIT },
    },
  };
}

const PROPOSAL: VexCloudDepositProposal = {
  proposalId: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  actor: "user",
  chainId: 4663,
  token: { address: "0x8Ff92566f2e81BDd68EDfAa8cde73942A723796b", symbol: "VEX", decimals: 18 },
  amountWei: String(5_000n * E18),
  from: W1,
  to: DEPOSIT,
  feeBound: {
    gasLimit: "180000",
    maxFeePerGasWei: "40000000",
    maxPriorityFeePerGasWei: "0",
    maxNetworkFeeWei: "7200000000000",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
  },
  usdMicroEstimate: "5000000",
  minimumWei: String(5_000n * E18),
  minimumMicroUsd: "5000000",
  provisionalCapMicroUsd: "25000000",
  walletVexWei: String(9_000n * E18),
  walletNativeWei: "100000000000000000",
  preparedAt: NOW,
  expiresAt: "2026-10-21T12:02:00.000Z",
};

const bridge = {
  account: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  depositWallets: vi.fn(),
  prepareDeposit: vi.fn(),
  submitDeposit: vi.fn(),
  prepareWithdrawal: vi.fn(),
  submitWithdrawal: vi.fn(),
  withdrawal: vi.fn(),
  claimCashback: vi.fn(),
  activity: vi.fn(),
  usage: vi.fn(),
  deposits: vi.fn(),
  alertGet: vi.fn(),
  alertSet: vi.fn(),
  autoTopUpGet: vi.fn(),
  prepareAutoTopUp: vi.fn(),
  submitAutoTopUp: vi.fn(),
  cancelWithdrawal: vi.fn(),
  withdrawalNotices: vi.fn(),
  dismissWithdrawalNotice: vi.fn(),
};

const onboarding = {
  getEnvState: vi.fn(),
  providerListModels: vi.fn(),
  providerPersist: vi.fn(),
};

function envWith(provider: { readonly name: string | null; readonly configured: boolean; readonly modelLabel: string | null }) {
  return { ok: true, data: { provider: { ...provider, endpointTag: null } } };
}

function renderSide() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <VexInferenceSide />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useUnresolvedWithdrawals.setState({ records: [] });
  for (const fn of [...Object.values(bridge), ...Object.values(onboarding)]) fn.mockReset();
  bridge.account.mockResolvedValue(signedIn());
  bridge.alertGet.mockResolvedValue({ ok: true, data: { alertPercent: 20, observation: null } });
  bridge.autoTopUpGet.mockReturnValue({ promise: Promise.resolve({ ok: true, data: { rule: null } }), cancel: vi.fn() });
  bridge.withdrawalNotices.mockReturnValue({
    promise: Promise.resolve({ ok: true, data: { state: "signed_in", notices: [], complete: true, checkedAt: NOW } }),
    cancel: vi.fn(),
  });
  bridge.depositWallets.mockReturnValue({
    promise: Promise.resolve({
      ok: true,
      data: {
        chainId: 4663,
        wallets: [
          { address: W1, label: "Main", vexWei: String(9_000n * E18) },
          { address: W2, label: "Trading", vexWei: null },
        ],
        readAt: NOW,
      },
    }),
    cancel: vi.fn(),
  });
  onboarding.getEnvState.mockResolvedValue(envWith({ name: "openrouter", configured: true, modelLabel: "some/model" }));
  onboarding.providerListModels.mockResolvedValue({
    ok: true,
    data: {
      models: [
        {
          modelId: "vex/model-a",
          displayName: "Model A",
          providerId: "vex",
          contextLength: 128000,
          pricingInputPerMillion: "1",
          pricingOutputPerMillion: "2",
        },
      ],
    },
  });
  Object.defineProperty(window, "vex", { configurable: true, value: { vexCloud: bridge, onboarding } });
});

afterEach(() => {
  cleanup();
});

async function quickTopUp(): Promise<HTMLElement> {
  const panel = await screen.findByRole("region", { name: QUICK_TOP_UP_TITLE });
  await waitFor(() => expect(panel.textContent).toContain("Main"));
  return panel;
}

describe("signed out", () => {
  it("is the sign-in consent, and signs in with exactly the listed wallets", async () => {
    bridge.account.mockResolvedValue({ ok: true, data: { state: "signed_out", reason: "not_signed_in", localWallets: [W1, W2] } });
    bridge.signIn.mockReturnValue({ promise: new Promise(() => undefined), cancel: vi.fn() });
    const { container } = renderSide();
    const press = await screen.findByRole("button", { name: "Sign in to Vex Inference" });
    expect(container.querySelector("[data-vex-models-inference]")).not.toBeNull();
    expect(screen.getByText("Not connected")).toBeTruthy();
    const listed = within(screen.getByRole("list", { name: "Wallets that will sign" })).getAllByRole("listitem");
    expect(listed.map((item) => item.textContent)).toEqual([W1, W2]);
    expect(screen.queryByRole("region", { name: QUICK_TOP_UP_TITLE })).toBeNull();
    fireEvent.click(press);
    expect(bridge.signIn).toHaveBeenCalledWith({ wallets: [W1, W2] });
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("an expired session says so", async () => {
    bridge.account.mockResolvedValue({ ok: true, data: { state: "signed_out", reason: "session_expired", localWallets: [W1] } });
    renderSide();
    expect(await screen.findByText("Session expired")).toBeTruthy();
  });

  it("with no in-app wallet the sign-in key is held and says why", async () => {
    bridge.account.mockResolvedValue({ ok: true, data: { state: "signed_out", reason: "not_signed_in", localWallets: [] } });
    renderSide();
    const press = await screen.findByRole("button", { name: "Sign in to Vex Inference" });
    expect((press as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/none exists yet/)).toBeTruthy();
  });
});

describe("connected bar and balance card", () => {
  it("draws Connected, the first linked wallet, the chain, and Disconnect, with no session end", async () => {
    bridge.signOut.mockResolvedValue({ ok: true, data: { signedOut: true } });
    const { container } = renderSide();
    const bar = await waitFor(() => {
      const found = container.querySelector("[data-vex-models-connected]");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(bar.textContent).toContain("Connected");
    expect(bar.textContent).toContain("0x1111…1111");
    expect(bar.textContent).toContain("Robinhood Chain");
    expect(bar.textContent).not.toContain("session end");
    fireEvent.click(within(bar).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(bridge.signOut).toHaveBeenCalledTimes(1));
  });

  it("Spendable now is Available plus the credit not final yet, and each row reads in VEX and dollars", async () => {
    const { container } = renderSide();
    const card = await waitFor(() => {
      const found = container.querySelector("[data-vex-models-balance]");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    const spend = within(card).getByText("Spendable now").parentElement;
    expect(spend?.textContent).toContain("21,000.00 VEX");
    expect(spend?.textContent).toContain("about $21.00");
    const rows = [...card.querySelectorAll("[data-vex-models-row]")].map((row) => row.getAttribute("data-vex-models-row"));
    expect(rows).toEqual(["withdrawable", "available", "provisional", "reserved"]);
    const provisional = card.querySelector("[data-vex-models-row='provisional']");
    expect(provisional?.textContent).toContain("Deposit credit, not final yet");
    expect(provisional?.textContent).toContain("1,000.00 VEX");
    expect(provisional?.textContent).toContain("about $1.00");
    expect(card.querySelector("[data-vex-models-row='reserved']")?.textContent).toContain("Reserved for running requests");
    expect(card.querySelector("[data-vex-models-rate-line]")?.textContent).toBe(
      "1 VEX = $0.001, rate 30 s old. Balances as of 12:00 UTC.",
    );
  });

  it("Withdrawing appears only when nonzero, and a missing withdrawable reads Not available", async () => {
    bridge.account.mockResolvedValue(
      signedIn({
        withdrawable: null,
        balances: { ...account().balances, pendingWithdrawal: amount(40n * E18, null) },
      }),
    );
    const { container } = renderSide();
    await waitFor(() => expect(container.querySelector("[data-vex-models-row='pendingWithdrawal']")).not.toBeNull());
    expect(container.querySelector("[data-vex-models-row='pendingWithdrawal']")?.textContent).toContain("Not available");
    expect(container.querySelector("[data-vex-models-row='withdrawable']")?.textContent).toContain("Not available");
  });

  it("without a rate the line says the price is not available", async () => {
    bridge.account.mockResolvedValue(signedIn({ rate: { available: false, reason: "stale" } }));
    const { container } = renderSide();
    await waitFor(() =>
      expect(container.querySelector("[data-vex-models-rate-line]")?.textContent).toContain(
        "The VEX price is not available right now.",
      ),
    );
  });
});

describe("Quick top-up", () => {
  it("offers $5, $10, $25, Max and Other, each with its VEX, and the step line", async () => {
    renderSide();
    const panel = await quickTopUp();
    const presets = within(within(panel).getByRole("radiogroup", { name: "Amount" })).getAllByRole("radio");
    expect(presets.map((preset) => preset.textContent)).toEqual([
      "$55,000 VEX",
      "$1010,000 VEX",
      "$2525,000 VEX",
      "Maxabout $9.00",
      "Other",
    ]);
    expect(panel.textContent).toContain("Your wallet asks 1 transaction");
    const flow = within(panel).getByRole("figure", { name: "Top-up progress" });
    expect([...flow.querySelectorAll(".vex-tflow__word")].map((word) => word.textContent)).toEqual([
      "Already linked",
      "Send",
      "Credit",
      "Finalize",
    ]);
    expect(flow.textContent).toContain(FINALIZE_DETAIL);
  });

  it("a preset only fills the amount: nothing is prepared or signed", async () => {
    renderSide();
    const panel = await quickTopUp();
    fireEvent.click(within(panel).getByRole("radio", { name: "$10, 10,000 VEX" }));
    expect(within(panel).getByRole("radio", { name: "$10, 10,000 VEX" }).getAttribute("aria-checked")).toBe("true");
    expect(within(panel).getByRole("button", { name: "Top up 10,000 VEX" })).toBeTruthy();
    // $10 is more than the wallet's 9,000 VEX: the key is held and the line says why.
    expect(screen.getByTestId("deposit-disabled-reason").textContent).toBe("That is more than this wallet holds (9,000 VEX).");
    fireEvent.click(within(panel).getByRole("radio", { name: "Other" }));
    expect((within(panel).getByLabelText("You send") as HTMLInputElement).value).toBe("10000");
    expect(bridge.prepareDeposit).not.toHaveBeenCalled();
    expect(bridge.submitDeposit).not.toHaveBeenCalled();
  });

  it("TOP UP prepares the amount and opens the existing approval card; one Approve press sends nothing", async () => {
    bridge.prepareDeposit.mockReturnValue({ promise: Promise.resolve({ ok: true, data: PROPOSAL }), cancel: vi.fn() });
    renderSide();
    const panel = await quickTopUp();
    fireEvent.click(within(panel).getByRole("radio", { name: "$5, 5,000 VEX" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Top up 5,000 VEX" }));
    expect(bridge.prepareDeposit).toHaveBeenCalledWith({ walletAddress: W1, amountText: "5000" });

    const card = await screen.findByTestId("deposit-approval");
    expect(within(card).getByText("Real funds")).toBeTruthy();
    expect(within(card).getByText("Deposit 5,000 VEX to Vex Inference.")).toBeTruthy();
    expect(within(card).getAllByText(DEPOSIT).length).toBeGreaterThan(0);
    const buttons = within(card).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Reject", "Approve deposit"]);
    await waitFor(() => expect(document.activeElement).toBe(buttons[0]));
    fireEvent.click(within(card).getByRole("button", { name: "Approve deposit" }));
    expect(bridge.submitDeposit).not.toHaveBeenCalled();
    expect(within(card).getByRole("button", { name: "Click again to confirm" })).toBeTruthy();

    fireEvent.click(within(card).getByRole("button", { name: "Reject" }));
    expect(await screen.findByText("Deposit rejected. Nothing was signed.")).toBeTruthy();
    expect(bridge.submitDeposit).not.toHaveBeenCalled();
  });

  it("a typed amount under the minimum holds the key with the form's reason", async () => {
    renderSide();
    const panel = await quickTopUp();
    fireEvent.click(within(panel).getByRole("radio", { name: "Other" }));
    fireEvent.change(within(panel).getByLabelText("You send"), { target: { value: "10" } });
    expect(screen.getByTestId("deposit-disabled-reason").textContent).toBe("The minimum is $5.00, about 5,000 VEX.");
    expect((within(panel).getByRole("button", { name: "Top up 10 VEX" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Change lists the wallets, the unlinked one disabled with its reason", async () => {
    renderSide();
    const panel = await quickTopUp();
    fireEvent.click(within(panel).getByRole("button", { name: "Change" }));
    expect(within(panel).getByTestId("deposit-unlinked").textContent).toContain("Trading 0x2222…2222");
  });
});

describe("the account's other sections", () => {
  it("Withdraw, Cashback, Auto top-up and History are reachable", async () => {
    renderSide();
    await quickTopUp();
    for (const name of ["Withdraw", "Cashback", "Auto top-up", "History"]) {
      expect(screen.getByRole("tab", { name })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("tab", { name: "Cashback" }));
    expect(await screen.findByRole("button", { name: "Claim to balance" })).toBeTruthy();
  });

  it("the balance card's Withdraw cell opens the Withdraw tab", async () => {
    const { container } = renderSide();
    await quickTopUp();
    const key = container.querySelector("[data-vex-models-balance-key='withdraw']");
    expect(key).not.toBeNull();
    if (key !== null) fireEvent.click(key);
    expect(screen.getByRole("tab", { name: "Withdraw" }).getAttribute("aria-selected")).toBe("true");
  });

  it("a balance below the alert says Needs you", async () => {
    bridge.alertGet.mockResolvedValue({
      ok: true,
      data: { alertPercent: 20, observation: { belowAlert: true, observedAt: NOW } },
    });
    renderSide();
    expect(await screen.findByText("Needs you: balance below your alert")).toBeTruthy();
  });
});

describe("which provider runs chats", () => {
  it("offers Vex Inference for chats when another provider runs them, and saves through the provider write", async () => {
    onboarding.providerPersist.mockResolvedValue({ ok: true, data: { verifiedLatencyMs: 42 } });
    const { container } = renderSide();
    await waitFor(() => expect(container.querySelector("[data-vex-models-chats='other']")).not.toBeNull());
    const use = await screen.findByRole("button", { name: "Use Vex Inference for chats" });
    expect((use as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(onboarding.providerListModels).toHaveBeenCalledWith({ provider: "vexcloud" }));
    const field = container.querySelector("#vex-models-inference-model");
    expect(field).not.toBeNull();
    if (field !== null) fireEvent.change(field, { target: { value: "vex/model-a" } });
    fireEvent.click(screen.getByRole("button", { name: "Use Vex Inference for chats" }));
    await waitFor(() => expect(onboarding.providerPersist).toHaveBeenCalledWith({ provider: "vexcloud", model: "vex/model-a" }));
    expect(await screen.findByText("Vex Inference saved (42ms). Changes apply the next time the agent starts.")).toBeTruthy();
  });

  it("says chats run on Vex Inference with the model, and offers changing it", async () => {
    onboarding.getEnvState.mockResolvedValue(envWith({ name: "vexcloud", configured: true, modelLabel: "vex/model-a" }));
    const { container } = renderSide();
    await waitFor(() => expect(container.querySelector("[data-vex-models-chats='vexcloud']")).not.toBeNull());
    expect(container.querySelector("[data-vex-models-chats]")?.textContent).toContain("Chats run on Vex Inference with vex/model-a.");
    expect(screen.getByRole("button", { name: "Change model" })).toBeTruthy();
  });
});
