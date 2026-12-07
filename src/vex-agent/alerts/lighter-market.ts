/**
 * Resolve the Lighter market a user names ("BTC on RHC", "ETH/USDC on Core")
 * to the one row of that environment's catalogue the watchlist and alerts
 * store: its market id, its catalogue symbol, perp or spot, its quote asset
 * and its bundle unit.
 *
 * The catalogue is the same one read the price source makes
 * (`readLighterCatalogue`, one call per environment through the shared client
 * and its 5-second cache), so resolving a market and pricing it a moment
 * later cost one request, not two.
 *
 *   - The symbol matches without regard to case: "btc" is BTC, "eth/usdc" is
 *     ETH/USDC. Perps are named by their base, spot markets by their pair.
 *   - Perp or spot comes from the catalogue's `market_type`, never from the
 *     words.
 *   - The quote asset is USDC on a Core perp, USDG on an RHC perp, and the
 *     pair's quote on spot.
 *   - Refusals: `unsupported_chain` (not core or rhc), `unknown_market` (no
 *     market of that name in that environment) and `market_inactive` (listed,
 *     but not trading). A catalogue that cannot be read is `no_price`.
 */

import { LIGHTER_ENVIRONMENTS, type LighterEnvironment } from "../../tools/lighter/constants.js";
import type { LighterMarketDetail } from "../../tools/lighter/types.js";
import {
  lighterAssetKey,
  lighterKindOf,
  lighterQuoteAsset,
  readLighterCatalogue,
  type LighterCatalogueOptions,
  type LighterMarketKind,
} from "./lighter-price-source.js";
import { lighterBundleUnit, type LighterBundleUnit } from "./lighter-units.js";

export type LighterMarketRefusalReason = "unsupported_chain" | "unknown_market" | "market_inactive" | "no_price";

export interface LighterMarketRefusal {
  readonly ok: false;
  readonly reason: LighterMarketRefusalReason;
  readonly message: string;
}

export interface ResolvedLighterMarket {
  readonly ok: true;
  readonly environment: LighterEnvironment;
  readonly marketId: number;
  /** The catalogue's own spelling ("BTC", "ETH/USDC", "1000PEPE"). */
  readonly symbol: string;
  readonly kind: LighterMarketKind;
  readonly quoteAsset: string;
  readonly assetKey: string;
  /** "1000PEPE" trades 1,000 PEPE per unit; `null` on a market of single units. */
  readonly bundle: LighterBundleUnit | null;
}

export interface ResolveLighterMarketInput {
  /** "core" or "rhc". */
  readonly environment: string;
  /** The market's symbol: "BTC" for a perp, "ETH/USDC" for spot. */
  readonly market: string;
}

/** The environment as people say it. */
export function lighterEnvironmentName(environment: LighterEnvironment): string {
  return environment === "rhc" ? "RHC" : "Core";
}

function refuse(reason: LighterMarketRefusalReason, message: string): LighterMarketRefusal {
  return { ok: false, reason, message };
}

function shown(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);
}

/** The environment a user named, or `null` when it is not core or rhc. */
export function parseLighterEnvironment(raw: string): LighterEnvironment | null {
  const value = raw.trim().toLowerCase();
  return (LIGHTER_ENVIRONMENTS as readonly string[]).includes(value) ? (value as LighterEnvironment) : null;
}

/** Pick the named market from a catalogue already read. */
export function resolveFromCatalogue(
  environment: LighterEnvironment,
  market: string,
  details: readonly LighterMarketDetail[],
): ResolvedLighterMarket | LighterMarketRefusal {
  const wanted = market.trim().toUpperCase();
  const where = `Lighter ${lighterEnvironmentName(environment)}`;
  const named = details.filter((detail) => detail.symbol.toUpperCase() === wanted);
  if (wanted.length === 0 || named.length === 0) {
    return refuse(
      "unknown_market",
      `No market on ${where} is named "${shown(market)}". Perps are named by their base (BTC), spot markets by their pair (${environment === "rhc" ? "ETH/USDG" : "ETH/USDC"}).`,
    );
  }
  const detail = named.find((candidate) => candidate.status === "active");
  if (detail === undefined) {
    return refuse("market_inactive", `${named[0]?.symbol ?? shown(market)} on ${where} is listed but not trading, so it has no price to follow.`);
  }
  const kind = lighterKindOf(detail.market_type);
  const quoteAsset = lighterQuoteAsset(environment, kind, detail.symbol);
  if (quoteAsset === null) {
    return refuse("unknown_market", `${detail.symbol} on ${where} does not name the asset it is priced in.`);
  }
  return {
    ok: true,
    environment,
    marketId: detail.market_id,
    symbol: detail.symbol,
    kind,
    quoteAsset,
    assetKey: lighterAssetKey(environment, detail.market_id),
    bundle: lighterBundleUnit(environment, detail.market_id, detail.symbol),
  };
}

/** Read the environment's catalogue and pick the named market from it. */
export async function resolveLighterMarket(
  input: ResolveLighterMarketInput,
  options: LighterCatalogueOptions = {},
): Promise<ResolvedLighterMarket | LighterMarketRefusal> {
  const environment = parseLighterEnvironment(input.environment);
  if (environment === null) {
    return refuse("unsupported_chain", `"${shown(input.environment)}" is not a Lighter environment. Use core or rhc.`);
  }
  let details: readonly LighterMarketDetail[];
  try {
    details = await readLighterCatalogue(environment, options);
  } catch (cause) {
    // A caller that gave up gets its abort back, not a refusal.
    if (options.signal?.aborted === true) throw cause;
    return refuse("no_price", `Lighter ${lighterEnvironmentName(environment)}'s market list could not be read just now. Try again in a moment.`);
  }
  return resolveFromCatalogue(environment, input.market, details);
}
