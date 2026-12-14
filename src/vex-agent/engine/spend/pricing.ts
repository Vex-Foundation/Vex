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
 * native) and `priceAssets` (Solana), and Khalani's token list for an EVM
 * token's decimals and a second price.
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

function positiveFinite(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A human decimal amount ("1.5") times a USD price. */
export function usdOfHumanAmount(amount: unknown, priceUsd: unknown): number | null {
  if (typeof amount === "string" && !/^\d+(\.\d+)?$/.test(amount.trim())) return null;
  const a = positiveFinite(amount);
  const p = positiveFinite(priceUsd);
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

export function isEvmNativeToken(token: string | null | undefined): boolean {
  if (token === null || token === undefined) return true;
  const t = token.trim();
  return t.length === 0 || /^(eth|native)$/i.test(t) || isKhalaniNativeAlias(t);
}

export interface TokenQuote {
  readonly priceUsd: number | null;
  readonly decimals: number | null;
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
  return positiveFinite(result.rows[0]?.token.extensions?.price?.usd);
}

/** Price and decimals of one EVM token (null or a native alias = the chain's native). */
export async function quoteEvmToken(
  chain: string | number,
  token: string | null,
  options: { readonly needDecimals: boolean },
): Promise<TokenQuote> {
  const chainId = await evmChainId(chain);
  if (chainId === null) return { priceUsd: null, decimals: null };
  const native = isEvmNativeToken(token);
  const address = native ? EVM_NATIVE_PLACEHOLDER : (token ?? "").trim();
  const dex = await withinPriceBudget(() => dexPriceEvm(chainId, address));
  let decimals: number | null = native ? 18 : null;
  let price = dex;
  if (price === null || (options.needDecimals && decimals === null)) {
    const info = await withinPriceBudget(() => resolveKhalaniTokenInfo(address, chainId));
    if (price === null) price = positiveFinite(info?.priceUsd);
    if (decimals === null && typeof info?.decimals === "number") decimals = info.decimals;
  }
  return { priceUsd: price, decimals };
}

/** USD of a human amount of an EVM token. */
export async function priceEvmHumanAmountUsd(
  chain: string | number,
  token: string | null,
  amount: unknown,
): Promise<number | null> {
  const quote = await quoteEvmToken(chain, token, { needDecimals: false });
  return usdOfHumanAmount(typeof amount === "number" ? String(amount) : amount, quote.priceUsd);
}

/** USD of a raw base-unit amount of an EVM token. */
export async function priceEvmRawAmountUsd(
  chain: string | number,
  token: string | null,
  amountRaw: unknown,
): Promise<number | null> {
  const quote = await quoteEvmToken(chain, token, { needDecimals: true });
  const human = humanOfRawAmount(amountRaw, quote.decimals);
  return human === null ? null : usdOfHumanAmount(String(human), quote.priceUsd);
}

// ── Solana ──────────────────────────────────────────────────────────────

const SOLANA_DOLLAR_MINTS = new Set([USDC_MINT, USDT_MINT, JUPUSD_MINT]);
const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** A symbol from the well-known list, or a mint. Null for anything else. */
export function resolveSolanaMint(tokenOrSymbol: string | null): { mint: string; decimals: number | null } | null {
  if (tokenOrSymbol === null) return { mint: SOL_MINT, decimals: SOL_DECIMALS };
  const t = tokenOrSymbol.trim();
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
  return positiveFinite(result.quotes.get(pricedAssetKey(asset))?.price);
}

/** USD of a human amount of a Solana token (symbol or mint; null = SOL). */
export async function priceSolanaHumanAmountUsd(tokenOrSymbol: string | null, amount: unknown): Promise<number | null> {
  const resolved = resolveSolanaMint(tokenOrSymbol);
  if (resolved === null) return null;
  const price = await withinPriceBudget(() => solanaPriceUsd(resolved.mint));
  return usdOfHumanAmount(typeof amount === "number" ? String(amount) : amount, price);
}

/** USD of a raw amount of a Solana token whose decimals are known here. */
export async function priceSolanaRawAmountUsd(tokenOrSymbol: string | null, amountRaw: unknown): Promise<number | null> {
  const resolved = resolveSolanaMint(tokenOrSymbol);
  if (resolved === null) return null;
  const human = humanOfRawAmount(amountRaw, resolved.decimals);
  if (human === null) return null;
  const price = await withinPriceBudget(() => solanaPriceUsd(resolved.mint));
  return usdOfHumanAmount(String(human), price);
}
