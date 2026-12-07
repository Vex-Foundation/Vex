/**
 * One price read over everything the watchlist and the alerts can hold: DEX
 * tokens (`price-source.ts`, keyless DexScreener) and Lighter markets
 * (`lighter-price-source.ts`, one catalogue read per environment).
 *
 * `priceAssets` splits the assets by kind, runs both sources in parallel and
 * returns ONE map keyed by `asset_key`. Each quote says what its price is in
 * (`quoteAsset`: `USD` for a token, USDC or USDG on Lighter) and which price
 * it is (`priceKind`: `dex`, `mark` or `last_trade`). Failures are kept per
 * source, so a Lighter outage can end only the Lighter part of a poll tick.
 *
 * A Lighter row is read back as `{ environment: chain, marketId: address,
 * symbol: label }`: a Lighter row's label is always the catalogue symbol it
 * was saved with, which is how a renamed or reused market id is caught (no
 * price, never a wrong one).
 */

import type { BoundedDecimal } from "../../tools/dexscreener/token-watch-price/decimal.js";
import { LIGHTER_ENVIRONMENTS, type LighterEnvironment } from "../../tools/lighter/constants.js";
import type { AlertAssetKind } from "../db/repos/price-alerts.js";
import {
  lighterAssetKey,
  priceLighterMarkets,
  type LighterCatalogueOptions,
  type LighterMarketKind,
  type LighterPriceAsset,
  type PriceLighterResult,
} from "./lighter-price-source.js";
import {
  assetKeyOf,
  priceTokens,
  type PriceTokensOptions,
  type PriceTokensResult,
} from "./price-source.js";

export interface TokenAsset {
  readonly kind: "token";
  /** The canonical DexScreener slug. */
  readonly chain: string;
  readonly address: string;
}

export type PricedAsset = TokenAsset | LighterPriceAsset;

export type AssetPriceKind = "dex" | "mark" | "last_trade";

interface QuoteFields {
  readonly assetKey: string;
  /** Exact decimal text, plain notation, in `quoteAsset`. */
  readonly price: string;
  readonly priceDecimal: BoundedDecimal;
  /** Percent over 24 hours, or `null` when the source cannot say it. */
  readonly change24hPct: number | null;
  /** The pool's symbol for a token, the catalogue symbol for a Lighter market. */
  readonly symbol: string | null;
}

export interface DexAssetQuote extends QuoteFields {
  readonly source: "dex";
  readonly quoteAsset: "USD";
  readonly priceKind: "dex";
  readonly pairAddress: string;
  readonly dexId: string;
}

export interface LighterAssetQuote extends QuoteFields {
  readonly source: "lighter";
  readonly quoteAsset: string;
  readonly priceKind: "mark" | "last_trade";
  readonly environment: LighterEnvironment;
  readonly marketId: number;
  readonly kind: LighterMarketKind;
}

export type AssetQuote = DexAssetQuote | LighterAssetQuote;

export interface PriceAssetsResult {
  readonly quotes: ReadonlyMap<string, AssetQuote>;
  /** Keys whose read failed this time, per source. */
  readonly failed: { readonly dex: readonly string[]; readonly lighter: readonly string[] };
}

export interface PriceAssetsOptions {
  readonly signal?: AbortSignal;
  /** Injected in tests; default to the two real sources. */
  readonly priceTokens?: (assets: readonly { chain: string; address: string }[], options?: PriceTokensOptions) => Promise<PriceTokensResult>;
  readonly priceLighter?: (assets: readonly LighterPriceAsset[], options?: LighterCatalogueOptions) => Promise<PriceLighterResult>;
}

export function pricedAssetKey(asset: PricedAsset): string {
  return asset.kind === "token"
    ? assetKeyOf({ chain: asset.chain, address: asset.address })
    : lighterAssetKey(asset.environment, asset.marketId);
}

function isLighterEnvironment(value: string): value is LighterEnvironment {
  return (LIGHTER_ENVIRONMENTS as readonly string[]).includes(value);
}

/**
 * The asset a stored row prices as, or `null` when a Lighter row's columns do
 * not name a market (the migration's CHECK keeps that from being stored).
 */
export function pricedAssetOfRow(row: {
  readonly assetKind: AlertAssetKind;
  readonly chain: string;
  readonly address: string;
  readonly label: string;
}): PricedAsset | null {
  if (row.assetKind === "token") return { kind: "token", chain: row.chain, address: row.address };
  if (!isLighterEnvironment(row.chain) || !/^(0|[1-9]\d{0,4})$/.test(row.address)) return null;
  return { kind: row.assetKind, environment: row.chain, marketId: Number(row.address), symbol: row.label };
}

/** Every failed key, both sources, sorted. */
export function allFailed(result: PriceAssetsResult): string[] {
  return [...result.failed.dex, ...result.failed.lighter].sort();
}

/**
 * Price every distinct asset once: the tokens through DexScreener, the
 * Lighter markets through one catalogue read per environment, in parallel.
 * A source with no assets is not called.
 */
export async function priceAssets(
  assets: readonly PricedAsset[],
  options: PriceAssetsOptions = {},
): Promise<PriceAssetsResult> {
  const tokens: TokenAsset[] = [];
  const markets: LighterPriceAsset[] = [];
  for (const asset of assets) {
    if (asset.kind === "token") tokens.push(asset);
    else markets.push(asset);
  }
  const signal = options.signal === undefined ? {} : { signal: options.signal };
  const readTokens = options.priceTokens ?? priceTokens;
  const readLighter = options.priceLighter ?? priceLighterMarkets;
  const [dex, lighter] = await Promise.all([
    tokens.length === 0
      ? Promise.resolve<PriceTokensResult>({ quotes: new Map(), failed: [] })
      : readTokens(tokens.map((token) => ({ chain: token.chain, address: token.address })), signal),
    markets.length === 0
      ? Promise.resolve<PriceLighterResult>({ quotes: new Map(), failed: [] })
      : readLighter(markets, signal),
  ]);

  const quotes = new Map<string, AssetQuote>();
  for (const [key, quote] of dex.quotes) {
    quotes.set(key, {
      source: "dex",
      assetKey: key,
      price: quote.priceUsd,
      priceDecimal: quote.price,
      quoteAsset: "USD",
      priceKind: "dex",
      change24hPct: quote.change24hPct,
      symbol: quote.symbol,
      pairAddress: quote.pairAddress,
      dexId: quote.dexId,
    });
  }
  for (const [key, quote] of lighter.quotes) {
    quotes.set(key, {
      source: "lighter",
      assetKey: key,
      price: quote.price,
      priceDecimal: quote.priceDecimal,
      quoteAsset: quote.quoteAsset,
      priceKind: quote.priceKind,
      change24hPct: quote.change24hPct,
      symbol: quote.symbol,
      environment: quote.environment,
      marketId: quote.marketId,
      kind: quote.kind,
    });
  }
  return { quotes, failed: { dex: dex.failed, lighter: lighter.failed } };
}
