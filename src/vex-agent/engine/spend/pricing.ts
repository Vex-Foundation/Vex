/**
 * Pre-execution USD estimates for the spending-limits guard.
 *
 * ESTIMATES, NEVER AUTHORITY. A price here decides only whether an action
 * fits the person's limits or waits for a card. Every lookup is bounded and
 * fail-soft: anything it cannot price is `null`, and the guard sends an
 * unpriced action to a card whenever a limit is on.
 *
 * Sources are the ones the app already prices holdings with: DexScreener
 * through `enrichKhalaniBalancePrices` (EVM, native looked up as the wrapped
 * native) and `priceAssets` (Solana), and Khalani's token list for a second
 * EVM price.
 *
 * THREE RULES THAT KEEP A PRICE HONEST.
 *  - A MISSING TOKEN IS UNPRICED, NEVER NATIVE. The chain's native coin is
 *    priced only when the caller names it ({@link EVM_NATIVE},
 *    {@link SOLANA_NATIVE}, or a recognised native alias). A null or empty
 *    token is null here, so the guard asks.
 *  - A PRICE MUST BE ABOVE ZERO. A provider's "0" is a missing price.
 *  - DECIMALS FOR A RAW AMOUNT COME FROM A VERIFIED SOURCE. The caller hands
 *    them in (a contract read, the chain registry, a stored intent, or a
 *    static well-known table); a provider token search is never used.
 */

import { resolveInclusiveEvmChain } from "@tools/evm-chains/resolver.js";
import { enrichKhalaniBalancePrices } from "@tools/khalani/balance-price-enrichment.js";
import { isKhalaniNativeAlias } from "@tools/khalani/native-token-identity.js";
import {
  SOL_DECIMALS,
  SOL_MINT,
  USDC_MINT,
  USDT_MINT,
  JUPUSD_MINT,
  WELL_KNOWN_SOLANA_TOKENS,
} from "@tools/solana-ecosystem/shared/solana-constants.js";
import { resolveKhalaniTokenInfo } from "@vex-agent/tools/protocols/khalani/handlers/bridge-usd.js";
import { priceAssets, pricedAssetKey } from "@vex-agent/alerts/prices.js";

/** How long one pricing attempt may take before the action counts as unpriced. */
export const SPEND_PRICE_TIMEOUT_MS = 6_000;

const EVM_NATIVE_PLACEHOLDER = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";

/** The explicit name for an EVM chain's native coin. */
export const EVM_NATIVE = "native";
/** The explicit name for SOL. */
export const SOLANA_NATIVE = "SOL";
/** Every EVM chain Vex signs on uses 18 decimals for its native coin. */
const EVM_NATIVE_DECIMALS = 18;

/** Resolve within the budget, or null. A rejection is null too. */
export async function withinPriceBudget<T>(
  work: () => Promise<T | null>,
  timeoutMs: number = SPEND_PRICE_TIMEOUT_MS,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work().catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function numberOf(value: unknown): number {
  return typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value.trim()) : Number.NaN;
}

function nonNegativeFinite(value: unknown): number | null {
  const n = numberOf(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A usable USD price: finite and ABOVE zero. A "0" price is a missing one. */
export function positivePrice(value: unknown): number | null {
  const n = numberOf(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A human decimal amount ("1.5") times a USD price. */
export function usdOfHumanAmount(amount: unknown, priceUsd: unknown): number | null {
  if (typeof amount === "string" && !/^\d+(\.\d+)?$/.test(amount.trim())) return null;
  const a = nonNegativeFinite(amount);
  const p = positivePrice(priceUsd);
  if (a === null || p === null) return null;
  const usd = a * p;
  return Number.isFinite(usd) ? usd : null;
}

/** An integer amount in base units at `decimals`, as a human number. */
export function humanOfRawAmount(raw: unknown, decimals: number | null | undefined): number | null {
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) return null;
  if (decimals === null || decimals === undefined || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    return null;
  }
  const digits = raw.trim().replace(/^0+(?=\d)/, "");
  const padded = digits.padStart(decimals + 1, "0");
  const whole = padded.slice(0, padded.length - decimals);
  const fraction = padded.slice(padded.length - decimals);
  const n = Number(decimals === 0 ? whole : `${whole}.${fraction}`);
  return Number.isFinite(n) ? n : null;
}

/** Whether `token` NAMES the chain's native coin. A missing token never does. */
export function isEvmNativeToken(token: string | null | undefined): boolean {
  if (token === null || token === undefined) return false;
  const t = token.trim();
  return t.length > 0 && (/^(eth|native)$/i.test(t) || isKhalaniNativeAlias(t));
}

function presentToken(token: string | null | undefined): string | null {
  return typeof token === "string" && token.trim().length > 0 ? token.trim() : null;
}

async function evmChainId(chain: string | number): Promise<number | null> {
  if (typeof chain === "number") return Number.isSafeInteger(chain) && chain > 0 ? chain : null;
  const trimmed = chain.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  if (/^eip155:\d+$/.test(trimmed)) return Number(trimmed.slice("eip155:".length));
  const resolved = await resolveInclusiveEvmChain(trimmed);
  return resolved.chainId;
}

async function dexPriceEvm(chainId: number, address: string): Promise<number | null> {
  const result = await enrichKhalaniBalancePrices([
    { address, chainId, name: "", symbol: "", decimals: 18, extensions: {} },
  ]);
  return positivePrice(result.rows[0]?.token.extensions?.price?.usd);
}

/**
 * The USD price of one EVM token: `token` is a contract address or an
 * explicit native name. A missing token is null (unpriced), never native.
 */
export async function priceEvmTokenUsd(chain: string | number, token: string | null): Promise<number | null> {
  const named = presentToken(token);
  if (named === null) return null;
  const chainId = await evmChainId(chain);
  if (chainId === null) return null;
  const address = isEvmNativeToken(named) ? EVM_NATIVE_PLACEHOLDER : named;
  const dex = await withinPriceBudget(() => dexPriceEvm(chainId, address));
  if (dex !== null) return dex;
  const info = await withinPriceBudget(() => resolveKhalaniTokenInfo(address, chainId));
  return positivePrice(info?.priceUsd);
}

/** USD of a human amount of an EVM token (an address or an explicit native name). */
export async function priceEvmHumanAmountUsd(
  chain: string | number,
  token: string | null,
  amount: unknown,
): Promise<number | null> {
  if (presentToken(token) === null) return null;
  const price = await priceEvmTokenUsd(chain, token);
  return usdOfHumanAmount(typeof amount === "number" ? String(amount) : amount, price);
}

/**
 * USD of a raw base-unit amount of an EVM token whose decimals the CALLER
 * read from a verified source. Null decimals are unpriced.
 */
export async function priceEvmRawAmountUsd(
  chain: string | number,
  token: string | null,
  amountRaw: unknown,
  verifiedDecimals: number | null,
): Promise<number | null> {
  if (presentToken(token) === null) return null;
  const human = humanOfRawAmount(amountRaw, verifiedDecimals);
  if (human === null) return null;
  return usdOfHumanAmount(String(human), await priceEvmTokenUsd(chain, token));
}

/** USD of a raw amount of the chain's native coin (18 decimals on every EVM chain Vex signs on). */
export function priceEvmNativeRawAmountUsd(chain: string | number, amountRaw: unknown): Promise<number | null> {
  return priceEvmRawAmountUsd(chain, EVM_NATIVE, amountRaw, EVM_NATIVE_DECIMALS);
}

// ── Solana ──────────────────────────────────────────────────────────────

const SOLANA_DOLLAR_MINTS = new Set([USDC_MINT, USDT_MINT, JUPUSD_MINT]);
const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * A symbol from the well-known list, or a mint. Null for anything else, and
 * null for a MISSING token: SOL is priced only when it is named.
 */
export function resolveSolanaMint(tokenOrSymbol: string | null): { mint: string; decimals: number | null } | null {
  const t = presentToken(tokenOrSymbol);
  if (t === null) return null;
  if (/^sol$/i.test(t)) return { mint: SOL_MINT, decimals: SOL_DECIMALS };
  const known = WELL_KNOWN_SOLANA_TOKENS.find(
    (token) => token.address === t || token.symbol.toLowerCase() === t.toLowerCase(),
  );
  if (known !== undefined) return { mint: known.address, decimals: known.decimals ?? null };
  if (BASE58_MINT.test(t)) return { mint: t, decimals: null };
  return null;
}

async function solanaPriceUsd(mint: string): Promise<number | null> {
  if (SOLANA_DOLLAR_MINTS.has(mint)) return 1;
  const asset = { kind: "token" as const, chain: "solana", address: mint };
  const result = await priceAssets([asset]);
  return positivePrice(result.quotes.get(pricedAssetKey(asset))?.price);
}

/** USD of a human amount of a Solana token (a symbol or a mint; a missing token is unpriced). */
export async function priceSolanaHumanAmountUsd(tokenOrSymbol: string | null, amount: unknown): Promise<number | null> {
  const resolved = resolveSolanaMint(tokenOrSymbol);
  if (resolved === null) return null;
  const price = await withinPriceBudget(() => solanaPriceUsd(resolved.mint));
  return usdOfHumanAmount(typeof amount === "number" ? String(amount) : amount, price);
}

/**
 * USD of a raw amount of a Solana token whose decimals are known HERE, from
 * the static well-known table. An unknown mint has no verified decimals and is
 * unpriced.
 */
export async function priceSolanaRawAmountUsd(tokenOrSymbol: string | null, amountRaw: unknown): Promise<number | null> {
  const resolved = resolveSolanaMint(tokenOrSymbol);
  if (resolved === null) return null;
  const human = humanOfRawAmount(amountRaw, resolved.decimals);
  if (human === null) return null;
  const price = await withinPriceBudget(() => solanaPriceUsd(resolved.mint));
  return usdOfHumanAmount(String(human), price);
}
