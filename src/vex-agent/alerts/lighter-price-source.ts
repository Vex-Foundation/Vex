/**
 * Prices for Lighter markets on the watchlist, the alert service and the
 * alert poller: ONE catalogue read per environment.
 *
 * `getAllMarketDetails(env, { filter: "all" })` returns every perp and spot
 * market of one environment in one request, so pricing any number of Lighter
 * rows costs at most one call for Core and one for RHC. The read goes through
 * the process's one `LighterClient` (`getLighterClient`), so it shares the
 * desk's rate limit (60 public requests a minute) and its 5-second response
 * cache; no second poll and no second budget. Public and keyless: it works
 * while the vault is locked.
 *
 * WHICH PRICE.
 *   - A perp is priced at `mark_price`, the price Lighter itself triggers
 *     stop-loss and take-profit orders on. No fallback: a perp with no mark
 *     has no price.
 *   - A spot market is priced at `last_trade_price`.
 *   - The 24 hour change is `daily_price_change`, a percent.
 * Every price goes through `parseBoundedDecimal`; a provider number is turned
 * into plain decimal text first, never compared as a float.
 *
 * NO WRONG PRICE. A market id that is missing from its catalogue, inactive,
 * of the other type, or whose symbol is no longer the one the row was saved
 * with (a renamed or reused id) gets no price. A failed environment lists
 * only its own keys in `failed`: an RHC outage never hides a Core price.
 */

import { getLighterClient, type LighterClient } from "../../tools/lighter/client.js";
import type { LighterEnvironment } from "../../tools/lighter/constants.js";
import type { LighterMarketDetail, LighterMarketDetailsResponse } from "../../tools/lighter/types.js";
import {
  isPositiveDecimal,
  parseBoundedDecimal,
  type BoundedDecimal,
} from "../../tools/dexscreener/token-watch-price/decimal.js";

export type LighterMarketKind = "lighter_perp" | "lighter_spot";
export type LighterPriceKind = "mark" | "last_trade";

/** One Lighter market as a row stores it. */
export interface LighterPriceAsset {
  readonly kind: LighterMarketKind;
  readonly environment: LighterEnvironment;
  readonly marketId: number;
  /** The catalogue symbol the row was saved with ("BTC", "ETH/USDC"). */
  readonly symbol: string;
}

export interface LighterQuote {
  readonly assetKey: string;
  readonly environment: LighterEnvironment;
  readonly marketId: number;
  readonly kind: LighterMarketKind;
  readonly symbol: string;
  /** Exact decimal text, plain notation, in `quoteAsset`. */
  readonly price: string;
  readonly priceDecimal: BoundedDecimal;
  readonly priceKind: LighterPriceKind;
  readonly quoteAsset: string;
  /** Percent over 24 hours, or `null` when the catalogue does not say it. */
  readonly change24hPct: number | null;
}

export interface PriceLighterResult {
  readonly quotes: ReadonlyMap<string, LighterQuote>;
  /** Asset keys whose environment could not be read this time. */
  readonly failed: readonly string[];
}

export type LighterCatalogueClient = Pick<LighterClient, "getAllMarketDetails">;

export interface LighterCatalogueOptions {
  readonly signal?: AbortSignal;
  /** Injected in tests; defaults to the process's one Lighter client. */
  readonly client?: LighterCatalogueClient;
}

const QUOTE_ASSET_PATTERN = /^[A-Za-z0-9]{1,16}$/;

/** What a perp's price is in, per environment. */
const PERP_QUOTE_ASSET: Readonly<Record<LighterEnvironment, string>> = { core: "USDC", rhc: "USDG" };

export function lighterAssetKey(environment: LighterEnvironment, marketId: number): string {
  return `lighter:${environment}:${marketId}`;
}

export function lighterKindOf(marketType: "perp" | "spot"): LighterMarketKind {
  return marketType === "perp" ? "lighter_perp" : "lighter_spot";
}

/**
 * What a market's price is in: USDC on a Core perp, USDG on an RHC perp, and
 * the symbol's own quote on spot ("ETH/USDC" -> "USDC"). `null` when a spot
 * symbol does not name one plainly.
 */
export function lighterQuoteAsset(
  environment: LighterEnvironment,
  kind: LighterMarketKind,
  symbol: string,
): string | null {
  if (kind === "lighter_perp") return PERP_QUOTE_ASSET[environment];
  const parts = symbol.split("/");
  if (parts.length !== 2) return null;
  const quote = parts[1] ?? "";
  return QUOTE_ASSET_PATTERN.test(quote) ? quote : null;
}

/**
 * A provider number as plain decimal text ("1.4303", "0.00000123"), or `null`
 * when it is not a finite non-negative number. Exponent notation is expanded
 * by moving the point in the digits, never by arithmetic.
 */
export function decimalTextFromNumber(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const text = String(value);
  const match = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (match === null) return text;
  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  const exponent = Number(match[3]);
  const digits = whole + fraction;
  const point = whole.length + exponent;
  if (point <= 0) return `0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return digits + "0".repeat(point - digits.length);
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

function detailsOf(catalogue: LighterMarketDetailsResponse): readonly LighterMarketDetail[] {
  return [...catalogue.order_book_details, ...catalogue.spot_order_book_details];
}

/** Read one environment's whole catalogue. Throws when it cannot be read. */
export async function readLighterCatalogue(
  environment: LighterEnvironment,
  options: LighterCatalogueOptions = {},
): Promise<readonly LighterMarketDetail[]> {
  const client = options.client ?? getLighterClient();
  const catalogue = await client.getAllMarketDetails(
    environment,
    { filter: "all" },
    options.signal === undefined ? {} : { signal: options.signal },
  );
  if (catalogue.code !== 200) throw new Error("Lighter did not return its market catalogue.");
  return detailsOf(catalogue);
}

/** Price one market from its environment's catalogue, or `null` when it has no price we act on. */
export function quoteFromCatalogue(
  asset: LighterPriceAsset,
  details: readonly LighterMarketDetail[],
): LighterQuote | null {
  const detail = details.find((candidate) => candidate.market_id === asset.marketId);
  if (detail === undefined || detail.status !== "active") return null;
  if (lighterKindOf(detail.market_type) !== asset.kind || detail.symbol !== asset.symbol) return null;
  const quoteAsset = lighterQuoteAsset(asset.environment, asset.kind, detail.symbol);
  if (quoteAsset === null) return null;

  const priceKind: LighterPriceKind = asset.kind === "lighter_perp" ? "mark" : "last_trade";
  const text = priceKind === "mark"
    ? (typeof detail.mark_price === "string" ? detail.mark_price : null)
    : decimalTextFromNumber(detail.last_trade_price);
  const priceDecimal = parseBoundedDecimal(text);
  if (text === null || priceDecimal === null || !isPositiveDecimal(priceDecimal)) return null;

  const change = detail.daily_price_change;
  return {
    assetKey: lighterAssetKey(asset.environment, asset.marketId),
    environment: asset.environment,
    marketId: asset.marketId,
    kind: asset.kind,
    symbol: detail.symbol,
    price: text,
    priceDecimal,
    priceKind,
    quoteAsset,
    change24hPct: typeof change === "number" && Number.isFinite(change) ? change : null,
  };
}

/**
 * Price every distinct Lighter market with one catalogue read per environment
 * that has one. Unpriced markets are absent from `quotes`; the keys of an
 * environment whose read failed are listed in `failed`.
 */
export async function priceLighterMarkets(
  assets: readonly LighterPriceAsset[],
  options: LighterCatalogueOptions = {},
): Promise<PriceLighterResult> {
  const byEnvironment = new Map<LighterEnvironment, Map<string, LighterPriceAsset>>();
  for (const asset of assets) {
    const group = byEnvironment.get(asset.environment) ?? new Map<string, LighterPriceAsset>();
    group.set(lighterAssetKey(asset.environment, asset.marketId), asset);
    byEnvironment.set(asset.environment, group);
  }

  const quotes = new Map<string, LighterQuote>();
  const failed: string[] = [];
  await Promise.all([...byEnvironment.entries()].map(async ([environment, group]) => {
    let details: readonly LighterMarketDetail[];
    try {
      details = await readLighterCatalogue(environment, options);
    } catch {
      failed.push(...group.keys());
      return;
    }
    for (const [key, asset] of group) {
      const quote = quoteFromCatalogue(asset, details);
      if (quote !== null) quotes.set(key, quote);
    }
  }));
  failed.sort();
  return { quotes, failed };
}
