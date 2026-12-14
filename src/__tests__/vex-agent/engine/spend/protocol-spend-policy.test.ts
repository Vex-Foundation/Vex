/**
 * How each mutating protocol tool is classified and priced before it runs
 * (contract `vex-app/docs/SPEND_LIMITS.md`, rule 4 and the USD sources).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeProtocolContext } from "../../tools/_test-context.js";

const orderIntent = vi.fn();
const ocoIntent = vi.fn();
const preview = vi.fn();
const lifecycleIntent = vi.fn();
const onboardingIntent = vi.fn();
const evmHuman = vi.fn();
const evmRaw = vi.fn();
const solHuman = vi.fn();
const solRaw = vi.fn();

vi.mock("@vex-agent/db/repos/lighter-order-execution-intents.js", () => ({ findByIntentId: (...a: unknown[]) => orderIntent(...a) }));
vi.mock("@vex-agent/db/repos/lighter-oco-execution-intents.js", () => ({ findByIntentId: (...a: unknown[]) => ocoIntent(...a) }));
vi.mock("@vex-agent/db/repos/lighter-order-previews.js", () => ({ findById: (...a: unknown[]) => preview(...a) }));
vi.mock("@vex-agent/db/repos/lighter-order-lifecycle-intents.js", () => ({ findByIntentId: (...a: unknown[]) => lifecycleIntent(...a) }));
vi.mock("@vex-agent/db/repos/lighter-onboarding-intents.js", () => ({ findByIntentId: (...a: unknown[]) => onboardingIntent(...a) }));
vi.mock("@vex-agent/engine/spend/pricing.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/engine/spend/pricing.js")>("@vex-agent/engine/spend/pricing.js");
  return {
    ...actual,
    priceEvmHumanAmountUsd: (...a: unknown[]) => evmHuman(...a),
    priceEvmRawAmountUsd: (...a: unknown[]) => evmRaw(...a),
    priceSolanaHumanAmountUsd: (...a: unknown[]) => solHuman(...a),
    priceSolanaRawAmountUsd: (...a: unknown[]) => solRaw(...a),
  };
});

const { protocolSpendPolicy } = await import("@vex-agent/tools/protocols/runtime/spend-policy.js");
import type { SpendAssessmentFacts } from "@vex-agent/tools/protocols/runtime/spend-policy.js";
import type {
  BridgeAssetIdentity,
  VerifiedEvmBridgeAssetIdentity,
} from "@vex-agent/tools/protocols/bridge-token-identity-contract.js";

const context = makeProtocolContext({ sessionPermission: "full", sessionId: "session-1" });

async function assess(toolId: string, params: Record<string, unknown>, facts: SpendAssessmentFacts = {}) {
  const policy = protocolSpendPolicy(toolId);
  if (policy.kind === "exempt") throw new Error(`${toolId} is exempt`);
  return policy.assess(params, context, facts);
}

function verifiedSource(overrides: Partial<VerifiedEvmBridgeAssetIdentity> = {}): VerifiedEvmBridgeAssetIdentity {
  return {
    family: "eip155",
    kind: "erc20",
    chainId: 8453,
    tokenAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    symbol: "USDC",
    decimals: 6,
    metadataSource: "rpc_contract",
    symbolSanitized: false,
    ...overrides,
  };
}

function bridgeFacts(source: BridgeAssetIdentity, amountRaw = "1000"): SpendAssessmentFacts {
  return { bridgeTokenPreview: { source, destination: source, amountRaw, amountHuman: null } };
}

beforeEach(() => {
  for (const fn of [orderIntent, ocoIntent, preview, lifecycleIntent, onboardingIntent, evmHuman, evmRaw, solHuman, solRaw]) fn.mockReset();
});

describe("classification", () => {
  it("risk-reducing and no-funds tools are exempt", () => {
    for (const toolId of [
      "lighter.order.cancel", "lighter.order.cancelAll", "lighter.position.close", "lighter.withdraw",
      "lighter.withdraw.claim", "lighter.key.register", "solana.predict.sell", "solana.predict.claim",
      "solana.predict.closeAll", "solana.lend.withdraw", "pendle.claim", "pendle.pt.redeem",
      "morpho.vault.withdraw", "morpho.market.withdraw", "morpho.rewards.claim", "pools.claim_fees",
      "pools.holder_rewards_claim", "launchpads.image_publish",
    ]) {
      expect(protocolSpendPolicy(toolId).kind, toolId).toBe("exempt");
    }
  });

  it("launches are their own kind", () => {
    expect(protocolSpendPolicy("pools.launch_execute").kind).toBe("launch");
    expect(protocolSpendPolicy("virtuals.launch.execute").kind).toBe("launch");
  });

  it("when in doubt, a kind counts: an unknown tool is counted and unpriced", async () => {
    expect(protocolSpendPolicy("someprotocol.new.write").kind).toBe("counted");
    expect(await assess("someprotocol.new.write", {})).toEqual({ usd: null });
    expect(await assess("lighter.fees.approve", { intentId: "x" })).toEqual({ usd: null });
    expect(await assess("morpho.market.borrow", {})).toEqual({ usd: null });
  });
});

describe("USD before execution", () => {
  it("an EVM swap prices its human input amount on its chain", async () => {
    evmHuman.mockResolvedValue(240);
    expect(await assess("kyberswap.swap.execute", { chain: "base", tokenIn: "0xToken", amountIn: "100" })).toEqual({ usd: 240 });
    expect(evmHuman).toHaveBeenCalledWith("base", "0xToken", "100");
    expect(await assess("uniswap.swap.execute", { amountIn: "1" })).toEqual({ usd: null });
  });

  it("a bridge prices its raw input with the decimals the prequote gate read ON CHAIN", async () => {
    evmRaw.mockResolvedValue(55);
    const params = { fromChain: "base", fromToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amountRaw: "1000" };
    expect(await assess("relay.bridge", params, bridgeFacts(verifiedSource()))).toEqual({ usd: 55 });
    expect(evmRaw).toHaveBeenCalledWith(8453, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "1000", 6);
    await assess("khalani.bridge", params, bridgeFacts(verifiedSource({ kind: "native", decimals: 18, metadataSource: "chain_registry" })));
    expect(evmRaw).toHaveBeenLastCalledWith(8453, "native", "1000", 18);
  });

  it("a bridge with no verified source decimals is unpriced, never priced from a provider search", async () => {
    const params = { fromChain: "base", fromToken: "0xabc", amountRaw: "1000" };
    expect(await assess("khalani.bridge", params)).toEqual({ usd: null });
    expect(await assess("khalani.bridge", params, bridgeFacts({
      family: "eip155", kind: "metadata_unavailable", chainId: 8453, tokenAddress: "0xabc", symbol: null, decimals: null,
      metadataSource: "rpc_contract_unavailable", symbolSanitized: false,
      metadataErrorCode: "contract_metadata_unavailable", metadataErrorMessage: "unreadable",
    }))).toEqual({ usd: null });
    // The verified preview must describe THIS amount.
    expect(await assess("khalani.bridge", params, bridgeFacts(verifiedSource(), "999"))).toEqual({ usd: null });
    expect(evmRaw).not.toHaveBeenCalled();
  });

  it("an EXACT_OUTPUT Khalani bridge names what it delivers, not what it spends: unpriced", async () => {
    const params = { fromChain: "base", fromToken: "0xabc", amountRaw: "1000", tradeType: "EXACT_OUTPUT" };
    expect(await assess("khalani.bridge", params, bridgeFacts(verifiedSource()))).toEqual({ usd: null });
    expect(evmRaw).not.toHaveBeenCalled();
  });

  it("Pendle rollover, LP transfer and LP-to-PT name no input token: unpriced, never the native coin (review C3)", async () => {
    for (const toolId of ["pendle.pt.rollover", "pendle.lp.transfer", "pendle.lp.toPt"]) {
      expect(await assess(toolId, { chain: "base", fromPt: "0xpt", fromMarket: "0xm", market: "0xm", amountIn: "100" }), toolId).toEqual({ usd: null });
    }
    expect(evmHuman).not.toHaveBeenCalled();
  });

  it("a prediction buy is already in dollars", async () => {
    expect(await assess("solana.predict.buy", { amountUsdc: 12.5 })).toEqual({ usd: 12.5 });
    expect(await assess("solana.predict.buy", { amountUsdc: "12.5" })).toEqual({ usd: null });
  });

  it("a Solana swap prices its human input", async () => {
    solHuman.mockResolvedValue(30);
    expect(await assess("solana.swap.execute", { tokenIn: "SOL", amountIn: "0.2" })).toEqual({ usd: 30 });
  });

  it("a Virtuals buy prices the VIRTUAL it spends; a sell prices the agent token", async () => {
    evmHuman.mockResolvedValue(10);
    await assess("virtuals.trade.execute", { chain: "base", side: "buy", token: "0xAgent", amountIn: "5" });
    expect(evmHuman).toHaveBeenLastCalledWith("base", "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", "5");
    await assess("virtuals.trade.execute", { chain: "base", side: "sell", token: "0xAgent", amountIn: "5" });
    expect(evmHuman).toHaveBeenLastCalledWith("base", "0xAgent", "5");
  });
});

describe("Lighter", () => {
  const intent = { intentId: "i-1", environment: "core", previewId: "p-1", reduceOnly: false };

  it("an order create counts its quote notional", async () => {
    orderIntent.mockResolvedValue(intent);
    preview.mockResolvedValue({ previewJson: { quoteNotional: { display: "240.5", decimals: 6 } } });
    expect(await assess("lighter.order.create", { intentId: "i-1" })).toEqual({ usd: 240.5 });
    expect(preview).toHaveBeenCalledWith("session-1", "core", "p-1");
  });

  it("a reduce-only order is risk-reducing", async () => {
    orderIntent.mockResolvedValue({ ...intent, reduceOnly: true });
    expect(await assess("lighter.order.create", { intentId: "i-1" })).toEqual({ usd: null, riskReducing: true });
  });

  it("an OCO (reduce-only protection legs) is risk-reducing", async () => {
    orderIntent.mockResolvedValue(null);
    ocoIntent.mockResolvedValue({ intentId: "oco-1" });
    expect(await assess("lighter.order.create", { intentId: "oco-1" })).toEqual({ usd: null, riskReducing: true });
  });

  it("an unknown intent is unpriced", async () => {
    orderIntent.mockResolvedValue(null);
    ocoIntent.mockResolvedValue(null);
    expect(await assess("lighter.order.create", { intentId: "nope" })).toEqual({ usd: null });
  });

  it("a modify with a missing factor is unpriced, never read as zero and exempted", async () => {
    lifecycleIntent.mockResolvedValue({
      actionType: "modify", reduceOnly: false,
      providerSnapshotJson: { remainingBaseAmount: "1", price: "100", requestedBaseAmount: "2", requestedPrice: null },
    });
    expect(await assess("lighter.order.modify", { intentId: "m-1" })).toEqual({ usd: null });
  });

  it("a modify counts the NEW notional only when it raises notional", async () => {
    const snapshot = { remainingBaseAmount: "1", price: "100", requestedBaseAmount: "2", requestedPrice: "100" };
    lifecycleIntent.mockResolvedValue({ actionType: "modify", reduceOnly: false, providerSnapshotJson: snapshot });
    expect(await assess("lighter.order.modify", { intentId: "m-1" })).toEqual({ usd: 200 });
    lifecycleIntent.mockResolvedValue({ actionType: "modify", reduceOnly: false, providerSnapshotJson: { ...snapshot, requestedBaseAmount: "0.5" } });
    expect(await assess("lighter.order.modify", { intentId: "m-1" })).toEqual({ usd: null, riskReducing: true });
    lifecycleIntent.mockResolvedValue({ actionType: "modify", reduceOnly: true, providerSnapshotJson: snapshot });
    expect(await assess("lighter.order.modify", { intentId: "m-1" })).toEqual({ usd: null, riskReducing: true });
  });

  it("a deposit counts its dollar amount", async () => {
    onboardingIntent.mockResolvedValue({
      sessionId: "session-1", capability: "deposit", settlementTokenSymbol: "USDC", settlementTokenDecimals: 6, amountUnits: "250000000",
    });
    expect(await assess("lighter.deposit", { intentId: "d-1" })).toEqual({ usd: 250 });
    onboardingIntent.mockResolvedValue({
      sessionId: "other-session", capability: "deposit", settlementTokenSymbol: "USDC", settlementTokenDecimals: 6, amountUnits: "250000000",
    });
    expect(await assess("lighter.deposit", { intentId: "d-1" })).toEqual({ usd: null });
  });
});
