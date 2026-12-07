/**
 * Lighter Core's catalogue as ticker rows, keyless and read only.
 *
 * ONE call: `getAllMarketDetails("core", { filter: "all" })` from the shared
 * Lighter client (`src/tools/lighter/client.ts`), which returns every perp and
 * spot market with its day's figures. Going through the shared client keeps
 * Lighter's own rate budget (60 public reads a minute) and cache in charge, so
 * the overview and the watchlist never run two polls against one catalogue.
 * On top of that the reader's 60 second window applies, like every venue.
 *
 * The figures, measured live on 2026-12-07 (see `CexPublic.md`):
 *
 *  - `daily_price_change` is already a PERCENT (BTC answered 1.36 with its
 *    price at 46606, not a dollar move).
 *  - The window ROLLS, not the UTC day: the open it implied (45981) matched
 *    the 5 minute candle 24 hours earlier (45910 to 46051), not the 00:00 UTC
 *    open (46403). Its start is not exact to the minute: a later SOL reading
 *    implied the price 23 to 24 hours back.
 *  - `daily_quote_token_volume` is the quote volume.
 *
 * Only `active` markets are kept. A perpetual is quoted in USD; a spot market
 * names its quote (`ETH/USDC`). Stock contracts are marked from the verified
 * listing identities in `src/lib/lighter-stock-listings.ts`, never from the
 * ticker text, and every other market is left unclassified, the same rule
 * the Lighter desk uses.
 */

import { verifiedLighterStockTicker } from "../../lib/lighter-stock-listings.js";
import {
  buildTickerRow,
  splitUnitMultiplier,
  venueRows,
  type TickerRow,
  type VenueAnswer,
} from "../../lib/market-overview/ticker.js";
import { ErrorCodes, VexError } from "../../errors.js";
import { getLighterClient, type LighterClient } from "../lighter/client.js";
import { LIGHTER_ENDPOINTS } from "../lighter/constants.js";
import type { LighterMarketDetail, LighterMarketDetailsResponse } from "../lighter/types.js";
import {
  getCexPublicReader,
  unavailableFrom,
  type CexPublicReader,
  type CexReadResult,
} from "./read.js";

const LIGHTER_CORE_HOST = new URL(LIGHTER_ENDPOINTS.core.restBaseUrl).host;
/** Lighter perpetuals settle in USDC and are quoted in USD. */
const LIGHTER_PERP_QUOTE = "USD";

export type LighterCatalogueClient = Pick<LighterClient, "getAllMarketDetails">;

function failureFrom(err: unknown): CexReadResult<never> {
  if (!(err instanceof VexError)) {
    return { ok: false, reason: "network", detail: "the venue could not be reached" };
  }
  const status = err.httpStatus;
  if (status === 451 || status === 403) return { ok: false, reason: "geo_blocked", detail: `HTTP ${status}` };
  if (err.code === ErrorCodes.LIGHTER_RATE_LIMITED) {
    return {
      ok: false,
      reason: "rate_limited",
      detail: "HTTP 429",
      ...(err.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: err.retryAfterSeconds }),
    };
  }
  if (err.code === ErrorCodes.LIGHTER_TIMEOUT) return { ok: false, reason: "timeout", detail: "no answer in time" };
  if (err.code === ErrorCodes.LIGHTER_INVALID_RESPONSE) {
    return { ok: false, reason: "invalid", detail: "unexpected catalogue shape" };
  }
  if (status !== undefined) return { ok: false, reason: "http", detail: `HTTP ${status}` };
  return { ok: false, reason: "network", detail: "the venue could not be reached" };
}

function rowFrom(market: LighterMarketDetail, observedAt: number): TickerRow | undefined {
  if (market.status !== "active") return undefined;
  const stockTicker = verifiedLighterStockTicker("core", {
    marketId: market.market_id,
    baseAssetId: market.base_asset_id,
    quoteAssetId: market.quote_asset_id,
    marketType: market.market_type,
    symbol: market.symbol,
  });

  let base: string;
  let quote: string;
  let unitMultiplier = 1;
  if (market.market_type === "spot") {
    const [spotBase, spotQuote] = market.symbol.split("/");
    if (!spotBase || !spotQuote) return undefined;
    base = spotBase;
    quote = spotQuote;
  } else {
    const unit = splitUnitMultiplier(market.symbol);
    base = unit.base;
    unitMultiplier = unit.unitMultiplier;
    quote = LIGHTER_PERP_QUOTE;
  }

  return buildTickerRow({
    venue: "lighter",
    kind: market.market_type,
    symbol: market.symbol,
    base: stockTicker ?? base,
    quote,
    unitMultiplier,
    last: market.last_trade_price ?? Number.NaN,
    changePct24h: market.daily_price_change ?? Number.NaN,
    quoteVolume24h: market.daily_quote_token_volume ?? Number.NaN,
    window: "rolling_24h",
    assetClass: stockTicker === undefined ? "unclassified" : "stock",
    observedAt,
  });
}

export async function readLighter(
  reader: CexPublicReader = getCexPublicReader(),
  client: LighterCatalogueClient = getLighterClient(),
): Promise<VenueAnswer> {
  const result = await reader.readVia<LighterMarketDetailsResponse>({
    key: "lighter:core:orderBookDetails:all",
    host: LIGHTER_CORE_HOST,
    run: async () => {
      try {
        const value = await client.getAllMarketDetails("core", { filter: "all" });
        return { ok: true, value, observedAt: reader.now() };
      } catch (err) {
        return failureFrom(err);
      }
    },
  });
  if (!result.ok) return unavailableFrom("lighter", result, reader.now());

  const rows: TickerRow[] = [];
  for (const market of [...result.value.order_book_details, ...result.value.spot_order_book_details]) {
    const row = rowFrom(market, result.observedAt);
    if (row !== undefined) rows.push(row);
  }
  return venueRows("lighter", rows, result.observedAt);
}
