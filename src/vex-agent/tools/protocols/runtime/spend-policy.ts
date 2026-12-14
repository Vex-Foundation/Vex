/**
 * How each mutating protocol tool meets Full access's spending limits
 * (contract `vex-app/docs/SPEND_LIMITS.md`, rules 2 to 4).
 *
 * THREE KINDS.
 *  - `exempt`: risk-reducing (cancel, close, withdraw or claim to the
 *    person's own wallet, redeem) or moves no funds at all. Never counted.
 *  - `launch`: a token launch. It has no card path, so over a limit, paused
 *    or unpriced it is refused and the person is pointed at the launch form.
 *  - `counted`: everything else. `assess` reads the pre-execution USD
 *    estimate from the call's own parameters or its prepared intent; null is
 *    unpriced, which asks whenever a limit is on.
 *
 * WHEN IN DOUBT, A KIND COUNTS: a tool missing from this table is `counted`
 * and unpriced, so a new mutating tool asks first until it is classified.
 *
 * A MISSING TOKEN IS UNPRICED, NEVER NATIVE: every assessor passes the token
 * the call names, and the pricer prices the native coin only when it is named
 * (`engine/spend/pricing.ts`). A raw amount is priced only with decimals from
 * a verified source: the bridge identity the prequote gate read from the
 * contract or the chain registry, a stored intent, or a static table.
 */

import * as lighterOcoExecutionIntentsRepo from "@vex-agent/db/repos/lighter-oco-execution-intents.js";
import * as lighterOnboardingIntentsRepo from "@vex-agent/db/repos/lighter-onboarding-intents.js";
import * as lighterOrderExecutionIntentsRepo from "@vex-agent/db/repos/lighter-order-execution-intents.js";
import * as lighterOrderLifecycleIntentsRepo from "@vex-agent/db/repos/lighter-order-lifecycle-intents.js";
import * as lighterOrderPreviewsRepo from "@vex-agent/db/repos/lighter-order-previews.js";
import type { SpendAssessment } from "@vex-agent/engine/spend/index.js";
import {
  EVM_NATIVE,
  humanOfRawAmount,
  priceEvmHumanAmountUsd,
  priceEvmRawAmountUsd,
  priceSolanaHumanAmountUsd,
  priceSolanaRawAmountUsd,
} from "@vex-agent/engine/spend/pricing.js";
import type { BridgeTokenIdentityPreview } from "../bridge-token-identity-contract.js";
import { VIRTUAL_TOKEN_BY_CHAIN } from "../virtuals/projectors.js";
import type { ProtocolExecutionContext } from "../types.js";

/** Facts the runtime already established before the spend gate runs. */
export interface SpendAssessmentFacts {
  /**
   * The bridge's source and destination assets as the prequote gate read them
   * from the contract or the chain registry: the only decimals a raw bridge
   * amount is priced with.
   */
  readonly bridgeTokenPreview?: BridgeTokenIdentityPreview;
}

export type SpendAssessor = (
  params: Record<string, unknown>,
  context: ProtocolExecutionContext,
  facts: SpendAssessmentFacts,
) => Promise<SpendAssessment>;

export type ProtocolSpendPolicy =
  | { readonly kind: "exempt" }
  | { readonly kind: "launch"; readonly assess: SpendAssessor }
  | { readonly kind: "counted"; readonly assess: SpendAssessor };

const UNPRICED: SpendAssessor = async () => ({ usd: null });

/** Contract rule 4: risk-reducing, never counted. */
const RISK_REDUCING_TOOLS: ReadonlySet<string> = new Set([
  "lighter.order.cancel",
  "lighter.order.cancelAll",
  "lighter.position.close",
  "lighter.withdraw",
  "lighter.withdraw.claim",
  "solana.predict.sell",
  "solana.predict.claim",
  "solana.predict.closeAll",
  "solana.lend.withdraw",
  "pendle.pt.redeem",
  "pendle.py.redeem",
  "pendle.sy.redeem",
  "pendle.lp.remove",
  "pendle.lp.removeDual",
  "pendle.claim",
  "morpho.vault.withdraw",
  "morpho.market.withdraw",
  "morpho.rewards.claim",
  "pools.claim_fees",
  "pools.holder_rewards_claim",
  "virtuals.launch.cancel",
]);

/** Mutating tools that move and commit no funds: a key registration, an image post. */
const NO_FUNDS_TOOLS: ReadonlySet<string> = new Set([
  "lighter.key.register",
  "launchpads.image_publish",
]);

const LAUNCH_TOOLS: ReadonlySet<string> = new Set([
  "pools.launch_execute",
  "virtuals.launch.execute",
]);

/** A non-negative decimal written as a string or a number; anything else is null. */
function decimalOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value.trim())) return null;
  const n = Number(value.trim());
  return Number.isFinite(n) ? n : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** `chain` + `tokenIn` + a HUMAN `amountIn`: the EVM swap and Pendle shape. */
const evmHumanInput: SpendAssessor = async (params) => {
  const chain = str(params.chain);
  if (chain === null) return { usd: null };
  return { usd: await priceEvmHumanAmountUsd(chain, str(params.tokenIn), params.amountIn) };
};

/**
 * `fromChain` + `fromToken` + a RAW `amountRaw`: the bridge shape. Priced from
 * the SOURCE asset the prequote gate verified (decimals read on chain or from
 * the chain registry, never a provider token search). An exact-output bridge
 * names the amount it DELIVERS, not the amount it spends, so it is unpriced.
 */
const evmRawBridgeInput: SpendAssessor = async (params, _context, facts) => {
  const chain = str(params.fromChain);
  const amountRaw = str(params.amountRaw);
  if (chain === null || amountRaw === null) return { usd: null };
  const tradeType = str(params.tradeType);
  if (tradeType !== null && tradeType.toUpperCase() !== "EXACT_INPUT") return { usd: null };
  const source = facts.bridgeTokenPreview?.source;
  if (source === undefined || source.family !== "eip155" || source.kind === "metadata_unavailable") {
    return { usd: null };
  }
  if (facts.bridgeTokenPreview?.amountRaw !== amountRaw) return { usd: null };
  const token = source.kind === "native" ? EVM_NATIVE : source.tokenAddress;
  return { usd: await priceEvmRawAmountUsd(source.chainId, token, amountRaw, source.decimals) };
};

const VIRTUALS_CHAIN_KEY: Readonly<Record<string, string>> = {
  base: "BASE",
  "8453": "BASE",
  robinhood: "ROBINHOOD",
  "4663": "ROBINHOOD",
};

const virtualsTrade: SpendAssessor = async (params) => {
  const chain = (str(params.chain) ?? "").toLowerCase();
  const key = VIRTUALS_CHAIN_KEY[chain];
  // Solana and Ethereum answer with a hand-off naming another tool; nothing
  // is signed here, so nothing is spent here.
  if (key === undefined) {
    return chain === "solana" || chain === "ethereum" ? { usd: null, riskReducing: true } : { usd: null };
  }
  const side = str(params.side);
  const token = side === "buy" ? VIRTUAL_TOKEN_BY_CHAIN[key] ?? null : str(params.token);
  if (token === null || (side !== "buy" && side !== "sell")) return { usd: null };
  return { usd: await priceEvmHumanAmountUsd(chain, token, params.amountIn) };
};

function readDisplayNumber(json: Record<string, unknown> | undefined, group: string): number | null {
  const section = json?.[group];
  if (typeof section !== "object" || section === null) return null;
  return decimalOf((section as Record<string, unknown>).display);
}

/** An order create counts its quote notional; a reduce-only order and an OCO (reduce-only legs) never count. */
const lighterOrderCreate: SpendAssessor = async (params, context) => {
  const sessionId = context.sessionId;
  const intentId = str(params.intentId);
  if (!sessionId || intentId === null) return { usd: null };
  const intent = await lighterOrderExecutionIntentsRepo.findByIntentId(sessionId, intentId);
  if (intent === null) {
    // An OCO built by `lighter.position.protect`: both legs are reduce-only
    // protection on an open position (`oco-execution-plan.ts`).
    const oco = await lighterOcoExecutionIntentsRepo.findByIntentId(sessionId, intentId);
    return oco === null ? { usd: null } : { usd: null, riskReducing: true };
  }
  if (intent.reduceOnly) return { usd: null, riskReducing: true };
  const preview = await lighterOrderPreviewsRepo.findById(sessionId, intent.environment, intent.previewId);
  return { usd: readDisplayNumber(preview?.previewJson, "quoteNotional") };
};

/** A modify counts its NEW notional when it raises notional; otherwise it is risk-reducing. */
const lighterOrderModify: SpendAssessor = async (params, context) => {
  const sessionId = context.sessionId;
  const intentId = str(params.intentId);
  if (!sessionId || intentId === null) return { usd: null };
  const intent = await lighterOrderLifecycleIntentsRepo.findByIntentId(sessionId, intentId);
  if (intent === null || intent.actionType !== "modify") return { usd: null };
  if (intent.reduceOnly) return { usd: null, riskReducing: true };
  const snapshot = intent.providerSnapshotJson;
  // Every factor must be a real decimal: a missing one is unpriced, never zero
  // (a zero would make any modify look notional-reducing and exempt it).
  const remaining = decimalOf(snapshot.remainingBaseAmount);
  const price = decimalOf(snapshot.price);
  const requested = decimalOf(snapshot.requestedBaseAmount);
  const requestedPrice = decimalOf(snapshot.requestedPrice);
  if (remaining === null || price === null || requested === null || requestedPrice === null) return { usd: null };
  const before = remaining * price;
  const after = requested * requestedPrice;
  if (!Number.isFinite(before) || !Number.isFinite(after)) return { usd: null };
  return after <= before ? { usd: null, riskReducing: true } : { usd: after };
};

const DOLLAR_SETTLEMENT_SYMBOLS: ReadonlySet<string> = new Set(["USDC", "USDG", "USDT"]);

/** A deposit counts its amount when it settles in a dollar token. */
const lighterDeposit: SpendAssessor = async (params, context) => {
  const intentId = str(params.intentId);
  if (!context.sessionId || intentId === null) return { usd: null };
  const intent = await lighterOnboardingIntentsRepo.findByIntentId(intentId);
  if (intent === null || intent.sessionId !== context.sessionId || intent.capability !== "deposit") {
    return { usd: null };
  }
  const symbol = (intent.settlementTokenSymbol ?? "").toUpperCase();
  if (!DOLLAR_SETTLEMENT_SYMBOLS.has(symbol)) return { usd: null };
  return { usd: humanOfRawAmount(intent.amountUnits, intent.settlementTokenDecimals) };
};

const COUNTED_ASSESSORS: Readonly<Record<string, SpendAssessor>> = {
  "kyberswap.swap.execute": evmHumanInput,
  "uniswap.swap.execute": evmHumanInput,
  "pendle.pt.buy": evmHumanInput,
  "pendle.pt.sell": evmHumanInput,
  "pendle.yt.buy": evmHumanInput,
  "pendle.yt.sell": evmHumanInput,
  "pendle.py.mint": evmHumanInput,
  "pendle.lp.add": evmHumanInput,
  "pendle.sy.mint": evmHumanInput,
  "pendle.lp.addKeepYt": evmHumanInput,
  // A rollover, an LP transfer and an LP-to-PT conversion name no input token
  // (`fromPt`, `fromMarket`, `market`): there is no reliable pre-execution USD
  // for a PT or LP position here, so each is unpriced and asks when a limit is on.
  "pendle.pt.rollover": UNPRICED,
  "pendle.lp.transfer": UNPRICED,
  "pendle.lp.toPt": UNPRICED,
  "khalani.bridge": evmRawBridgeInput,
  "relay.bridge": evmRawBridgeInput,
  "solana.swap.execute": async (params) => ({
    usd: await priceSolanaHumanAmountUsd(str(params.tokenIn), params.amountIn),
  }),
  "solana.predict.buy": async (params) => {
    const amount = params.amountUsdc;
    return { usd: typeof amount === "number" && Number.isFinite(amount) && amount >= 0 ? amount : null };
  },
  "solana.lend.deposit": async (params) => ({
    usd: await priceSolanaRawAmountUsd(str(params.asset), str(params.amountRaw)),
  }),
  "virtuals.trade.execute": virtualsTrade,
  "lighter.order.create": lighterOrderCreate,
  "lighter.order.modify": lighterOrderModify,
  "lighter.deposit": lighterDeposit,
};

export function protocolSpendPolicy(toolId: string): ProtocolSpendPolicy {
  if (RISK_REDUCING_TOOLS.has(toolId) || NO_FUNDS_TOOLS.has(toolId)) return { kind: "exempt" };
  if (LAUNCH_TOOLS.has(toolId)) return { kind: "launch", assess: UNPRICED };
  return { kind: "counted", assess: COUNTED_ASSESSORS[toolId] ?? UNPRICED };
}

/**
 * The tools whose OWN `simulateOnly` branch stops before any signer is opened
 * (each handler returns the would-be transaction with `simulateOnly: true`).
 * A call made with that flag is still gated like the action it rehearses, as
 * Restricted cards it; its reservation is released afterwards because the
 * branch provably signs nothing (`engine/spend/gate.ts`, `spendOutcomeOf`).
 */
export const HANDLER_SIMULATION_TOOLS: ReadonlySet<string> = new Set([
  "virtuals.trade.execute",
  "virtuals.launch.execute",
  "virtuals.launch.cancel",
  "pools.launch_execute",
  "pools.holder_rewards_claim",
  "pools.holder_rewards_distribute",
]);
