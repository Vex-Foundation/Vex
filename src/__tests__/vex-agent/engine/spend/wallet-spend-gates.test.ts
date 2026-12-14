/**
 * The wallet confirms meet Full access's spending limits before anything is
 * resolved, decrypted or claimed (contract `vex-app/docs/SPEND_LIMITS.md`).
 *
 * The REAL gates run here with the REAL guard over an in-memory limits store.
 * An `ask` must be the SAME card Restricted raises, bound to the same
 * proposal; an admission hands its reservation to the dispatcher's slot.
 * Restricted must be byte-for-byte what it was.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { PROPOSAL_DIGEST_VERSION } from "@vex-agent/db/contracts/wallet-transaction-intent.js";
import type { WalletTransactionIntent } from "@vex-agent/db/repos/wallet-transaction-intents.js";
import type { InternalToolContext } from "@vex-agent/tools/internal/types.js";
import { makeTestContext } from "../../tools/_test-context.js";
import { consistentWrapIntent } from "../../tools/internal/wallet/wrap/_wrap-row-fixture.js";
import { fakeSpendStore, resetFakeSpendStore } from "./_fake-spend-store.js";

vi.mock("@vex-agent/db/repos/spend-limits.js", async () =>
  (await import("./_fake-spend-store.js")).fakeSpendLimitsModule());
vi.mock("@vex-agent/db/repos/spend-ledger.js", async () =>
  (await import("./_fake-spend-store.js")).fakeSpendLedgerModule());

const priceEvmRaw = vi.fn<(...a: unknown[]) => Promise<number | null>>();
const priceEvmHuman = vi.fn<(...a: unknown[]) => Promise<number | null>>();
const priceSolanaHuman = vi.fn<(...a: unknown[]) => Promise<number | null>>();
vi.mock("@vex-agent/engine/spend/pricing.js", () => ({
  EVM_NATIVE: "native",
  SOLANA_NATIVE: "SOL",
  priceEvmNativeRawAmountUsd: (...a: unknown[]) => priceEvmRaw(...a),
  priceEvmHumanAmountUsd: (...a: unknown[]) => priceEvmHuman(...a),
  priceSolanaHumanAmountUsd: (...a: unknown[]) => priceSolanaHuman(...a),
}));

const txGetById = vi.fn();
vi.mock("@vex-agent/db/repos/wallet-transaction-intents.js", () => ({ getById: (...a: unknown[]) => txGetById(...a) }));
const wrapGetById = vi.fn();
vi.mock("@vex-agent/db/repos/wallet-wrap-intents.js", () => ({ getById: (...a: unknown[]) => wrapGetById(...a) }));
const sendGetById = vi.fn();
vi.mock("@vex-agent/db/repos/wallet-intents.js", () => ({ getById: (...a: unknown[]) => sendGetById(...a) }));

// Past the spend gate, the first thing each confirm does is resolve the
// selected address. Refusing there proves the gate let the call through
// while nothing was signed.
const resolveSelectedAddress = vi.fn(() => {
  throw new Error("stop after the spend gate");
});
vi.mock("@vex-agent/tools/internal/wallet/resolve.js", () => ({
  resolveSelectedAddress: () => resolveSelectedAddress(),
  resolveSigningWallet: () => resolveSelectedAddress(),
  walletScopeErrorToResult: (err: unknown) => ({ success: false, output: err instanceof Error ? err.message : "scope" }),
}));
vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { gateConfirm } = await import("@vex-agent/tools/internal/wallet/transaction/confirm-shared.js");
const { gateWrapConfirm } = await import("@vex-agent/tools/internal/wallet/wrap/gate.js");
const { handleWalletSendConfirm } = await import("@vex-agent/tools/internal/wallet/send/confirm.js");
const { digestOfIntent } = await import("@vex-agent/tools/internal/wallet/transaction/revalidate.js");
const { canonicalTransactionPreview } = await import("@vex-agent/tools/internal/wallet/transaction/preview.js");

const WALLET = "0x1111111111111111111111111111111111111111";
const TO = "0x2222222222222222222222222222222222222222";

function txIntent(evm: { data: string; valueWei: string }): WalletTransactionIntent {
  const decoded: WalletTransactionIntent["decoded"] = {
    family: "eip155",
    role: "native_transfer",
    standard: "native",
    functionName: "nativeTransfer",
    contract: null,
    criticalArgs: { recipient: TO, valueWei: evm.valueWei },
    unlimitedApproval: false,
    warnings: [],
  };
  const feeBounds: WalletTransactionIntent["feeBounds"] = {
    mode: "eip1559",
    gasLimit: "21000",
    maxFeePerGasWei: "1000000000",
    maxPriorityFeePerGasWei: "1000000",
    maxTotalFeeWei: "21000000000000",
  };
  const base: WalletTransactionIntent = {
    intentId: "wtx-1",
    sessionId: "session-1",
    walletAddress: WALLET,
    family: "eip155",
    chainAlias: "base",
    chainId: 8453,
    payload: { family: "eip155", evm: { to: TO, ...evm } },
    decoded,
    preview: canonicalTransactionPreview({ family: "eip155", chainAlias: "base", decoded, feeBounds, evmValueWei: evm.valueWei }),
    feeBounds,
    proposalDigest: "",
    proposalDigestVersion: PROPOSAL_DIGEST_VERSION,
    recentBlockhash: null,
    lastValidBlockHeight: null,
    status: "pending",
    failureStage: null,
    activityId: null,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    consumedAt: null,
    cancelledAt: null,
    txHash: null,
    failureReason: null,
    createdAt: new Date().toISOString(),
  };
  return { ...base, proposalDigest: digestOfIntent(base) };
}

function full(overrides: Partial<InternalToolContext> = {}): InternalToolContext {
  return makeTestContext({ sessionId: "session-1", sessionPermission: "full", spendReservation: { reservationId: null }, ...overrides });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetFakeSpendStore();
});

describe("WalletEvmTransactionConfirm / WalletSolanaTransactionConfirm (gateConfirm)", () => {
  it("over the per-trade limit: the same bound card Restricted raises, nothing resolved", async () => {
    txGetById.mockResolvedValue(txIntent({ data: "0x", valueWei: "100000000000000000" }));
    priceEvmRaw.mockResolvedValue(240);
    const outcome = await gateConfirm({ intentId: "wtx-1" }, full(), "eip155");
    if (outcome.kind !== "return") throw new Error("expected a card");
    expect(outcome.result.pendingApproval).toBe(true);
    expect(outcome.result.actionKind).toBe("user_wallet_broadcast");
    expect(outcome.result.output).toContain("over your $100 per-trade limit");
    expect(outcome.result.preparedApprovalBinding?.resource).toEqual({ table: "wallet_transaction_intents", intentId: "wtx-1" });
    expect(priceEvmRaw).toHaveBeenCalledWith(8453, "100000000000000000");
    expect(resolveSelectedAddress).not.toHaveBeenCalled();
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });

  it("under the limits: passes the spend gate, and its reservation rides the slot", async () => {
    txGetById.mockResolvedValue(txIntent({ data: "0x", valueWei: "1000" }));
    priceEvmRaw.mockResolvedValue(20);
    const context = full();
    const outcome = await gateConfirm({ intentId: "wtx-1" }, context, "eip155");
    expect(outcome.kind).toBe("return");
    expect(resolveSelectedAddress).toHaveBeenCalledTimes(1);
    expect(fakeSpendStore.ledger.map((row) => row.input.usd)).toEqual([20]);
    expect(context.spendReservation?.reservationId).toBe(fakeSpendStore.ledger[0]?.id);
  });

  it("calldata cannot be priced: it asks whenever a limit is on, and runs with limits off", async () => {
    txGetById.mockResolvedValue(txIntent({ data: "0xa9059cbb", valueWei: "0" }));
    const asked = await gateConfirm({ intentId: "wtx-1" }, full(), "eip155");
    if (asked.kind !== "return") throw new Error("expected a card");
    expect(asked.result.pendingApproval).toBe(true);
    expect(asked.result.output).toContain("Vex could not price this action before running it");
    expect(priceEvmRaw).not.toHaveBeenCalled();

    resetFakeSpendStore({ perTradeUsd: null, dailyUsd: null });
    await gateConfirm({ intentId: "wtx-1" }, full(), "eip155");
    expect(resolveSelectedAddress).toHaveBeenCalledTimes(1);
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });

  it("Restricted is unchanged: its own card, and the guard is never asked", async () => {
    fakeSpendStore.readThrows = true;
    txGetById.mockResolvedValue(txIntent({ data: "0x", valueWei: "1000" }));
    const outcome = await gateConfirm({ intentId: "wtx-1" }, makeTestContext({ sessionId: "session-1" }), "eip155");
    if (outcome.kind !== "return") throw new Error("expected a card");
    expect(outcome.result.pendingApproval).toBe(true);
    expect(outcome.result.output.startsWith("This transaction needs approval before it can be signed.")).toBe(true);
    expect(priceEvmRaw).not.toHaveBeenCalled();
  });
});

describe("WalletWrapConfirm (gateWrapConfirm)", () => {
  it("over a limit: the same bound card Restricted raises", async () => {
    const intent = consistentWrapIntent({ sessionId: "session-1" });
    wrapGetById.mockResolvedValue(intent);
    priceEvmRaw.mockResolvedValue(4_500);
    const outcome = await gateWrapConfirm({ intentId: intent.intentId }, full());
    if (outcome.kind !== "return") throw new Error("expected a card");
    expect(outcome.result.pendingApproval).toBe(true);
    expect(outcome.result.preparedApprovalBinding?.resource.intentId).toBe(intent.intentId);
    expect(priceEvmRaw).toHaveBeenCalledWith(8453, intent.amountRaw);
    expect(resolveSelectedAddress).not.toHaveBeenCalled();
  });

  it("under the limits: passes the spend gate with a reservation", async () => {
    const intent = consistentWrapIntent({ sessionId: "session-1" });
    wrapGetById.mockResolvedValue(intent);
    priceEvmRaw.mockResolvedValue(45);
    const context = full();
    await gateWrapConfirm({ intentId: intent.intentId }, context);
    expect(resolveSelectedAddress).toHaveBeenCalledTimes(1);
    expect(context.spendReservation?.reservationId).toBe(fakeSpendStore.ledger[0]?.id);
  });
});

describe("WalletSendConfirm", () => {
  const sendIntent = (overrides: Record<string, unknown> = {}) => ({
    intentId: "intent-1",
    sessionId: "session-1",
    walletAddress: WALLET,
    network: "eip155",
    chainAlias: "base",
    toAddress: TO,
    amount: "1.5",
    token: null,
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    ...overrides,
  });

  it("over a limit: the pending card with the sentence, nothing resolved", async () => {
    sendGetById.mockResolvedValue(sendIntent());
    priceEvmHuman.mockResolvedValue(4_800);
    const result = await handleWalletSendConfirm({ intentId: "intent-1", walletFamily: "eip155" }, full());
    expect(result.pendingApproval).toBe(true);
    expect(result.output).toContain("This is $4,800, over your $100 per-trade limit");
    // A stored null token IS the native coin by the intent's own definition,
    // and is named so to the pricer: a missing token is never native there.
    expect(priceEvmHuman).toHaveBeenCalledWith("base", "native", "1.5");
    expect(resolveSelectedAddress).not.toHaveBeenCalled();
  });

  it("an EVM transfer naming a bare symbol is unpriced, so it asks", async () => {
    sendGetById.mockResolvedValue(sendIntent({ token: "ETH" }));
    const result = await handleWalletSendConfirm({ intentId: "intent-1", walletFamily: "eip155" }, full());
    expect(priceEvmHuman).toHaveBeenCalledWith("base", null, "1.5");
    expect(result.pendingApproval).toBe(true);
  });

  it("a Solana transfer is priced on Solana", async () => {
    sendGetById.mockResolvedValue(sendIntent({ network: "solana", chainAlias: null, token: "USDC", amount: "40" }));
    priceSolanaHuman.mockResolvedValue(40);
    const context = full();
    await handleWalletSendConfirm({ intentId: "intent-1", walletFamily: "solana" }, context);
    expect(priceSolanaHuman).toHaveBeenCalledWith("USDC", "40");
    expect(resolveSelectedAddress).toHaveBeenCalledTimes(1);
    expect(context.spendReservation?.reservationId).toBe(fakeSpendStore.ledger[0]?.id);
  });

  it("an approved resume is never counted again", async () => {
    sendGetById.mockResolvedValue(sendIntent());
    await handleWalletSendConfirm({ intentId: "intent-1", walletFamily: "eip155" }, full({ approved: true }));
    expect(priceEvmHuman).not.toHaveBeenCalled();
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });
});
