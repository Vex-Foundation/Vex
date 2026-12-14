/**
 * Settlement against the REAL result builders the money handlers return
 * (review C2). A reservation is released only on proof nothing was signed or
 * broadcast; every other result counts, including the "never success"
 * outcomes a live bridge and a post-broadcast read-back failure produce.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { spendOutcomeOf } = await import("@vex-agent/engine/spend/gate.js");
const { bridgeResult } = await import("@vex-agent/tools/protocols/khalani/handlers/bridge-support.js");
const { buildBridgeFeeSkippedDisclosure } = await import("@tools/bridge-fee/fee-disclosure.js");
const { broadcastUnconfirmedFailure } = await import("@vex-agent/tools/protocols/pendle/handlers/broadcast-unconfirmed.js");
const { preSignRefusalResult } = await import("@vex-agent/tools/protocols/uniswap/handlers/swap/execute-failure.js");
const { classifyUniswapRevertError } = await import("@tools/uniswap/revert-mapping.js");
const sendResults = await import("@vex-agent/tools/internal/wallet/send/results.js");
const handlerHelpers = await import("@vex-agent/tools/protocols/handler-helpers.js");

const DEPOSIT_TX: `0x${string}` = `0x${"d".repeat(64)}`;
const APPROVAL_TX = `0x${"a".repeat(64)}`;

function khalani(status: string, extra: { depositTxHash?: string; legs?: Array<{ role: string; chain: string; txHash: string | null; status: string }> }) {
  const amount = { token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", amountHuman: "250", amountRaw: "250000000" };
  return bridgeResult({
    success: false,
    status,
    message: "recorded",
    executionId: 41,
    fromChainName: "Base",
    toChainName: "Arbitrum",
    routeType: "native-filler",
    etaSeconds: 30,
    amountIn: amount,
    amountOut: amount,
    vexFee: {
      disclosure: buildBridgeFeeSkippedDisclosure({ totalRaw: 250000000n, reason: "test" }),
      collection: "not_charged",
      collectionNote: "no fee",
    },
    nativeCost: {},
    legs: extra.legs ?? [],
    ...(extra.depositTxHash === undefined ? {} : { depositTxHash: extra.depositTxHash, orderId: "order-1" }),
  });
}

describe("results that COUNT", () => {
  it("a live Khalani bridge: success false, the hash only in depositTxHash and legs", () => {
    const result = khalani("pending", {
      depositTxHash: DEPOSIT_TX,
      legs: [{ role: "deposit", chain: "Base", txHash: DEPOSIT_TX, status: "pending" }],
    });
    expect(result.success).toBe(false);
    expect(spendOutcomeOf(result)).toBe("committed");
  });

  it("a Khalani bridge whose deposit never produced a hash still counts", () => {
    expect(spendOutcomeOf(khalani("pending", {}))).toBe("committed");
  });

  it("a Khalani deposit not attempted AFTER an approval leg was broadcast counts", () => {
    expect(spendOutcomeOf(khalani("not_attempted", {
      legs: [{ role: "approval", chain: "Base", txHash: APPROVAL_TX, status: "confirmed" }],
    }))).toBe("committed");
  });

  it("a Pendle broadcast whose read-back failed: no data at all, but it WAS broadcast", () => {
    const result = broadcastUnconfirmedFailure("pendle.pt.buy", DEPOSIT_TX, new Error("receipt timeout"));
    expect(result.data).toBeUndefined();
    expect(spendOutcomeOf(result)).toBe("committed");
  });

  it("a wallet send that broadcast but could not confirm", () => {
    const result = sendResults.failWith("Wallet transfer broadcast but confirmation unknown.", {
      _explorerRefs: [{ chain: "base", kind: "tx", ref: DEPOSIT_TX }],
    });
    expect(spendOutcomeOf(result)).toBe("committed");
    expect(spendOutcomeOf(sendResults.ok({ txHash: DEPOSIT_TX, chain: "base", status: "confirmed" }))).toBe("committed");
  });

  it("a Lighter order: the submitted order, and an error caught after submission", () => {
    expect(spendOutcomeOf(handlerHelpers.ok({ source: "vex_lighter_live_order_create", status: "submitted" }))).toBe("committed");
    expect(spendOutcomeOf(handlerHelpers.fail("Lighter order status read failed after submit"))).toBe("committed");
  });
});

describe("results that RELEASE: proof nothing was signed", () => {
  it("a Khalani deposit refused before anything was broadcast", () => {
    expect(spendOutcomeOf(khalani("not_attempted", {
      legs: [{ role: "deposit", chain: "Base", txHash: null, status: "not_attempted" }],
    }))).toBe("released");
  });

  it("a swap refused before signing (the venue's not_attempted)", () => {
    const result = preSignRefusalResult({
      eventRole: "swap",
      // The real classifier, on a router revert the gas estimate surfaced.
      classification: classifyUniswapRevertError(new Error("execution reverted: Too little received")),
      slippageBps: 100,
      executionId: 9,
    });
    expect(result.data?.status).toBe("not_attempted");
    expect(spendOutcomeOf(result)).toBe("released");
  });

  it("a wallet send whose nonce was refused before broadcast", () => {
    const result = sendResults.failWith("nonce refused", {
      message: "nonce refused", status: "not_attempted", retryable: true, failureCode: "broadcast_error",
    });
    expect(spendOutcomeOf(result)).toBe("released");
  });

  it("a card raised instead of executing", () => {
    expect(spendOutcomeOf({ success: false, output: "needs approval", pendingApproval: true })).toBe("released");
  });
});
