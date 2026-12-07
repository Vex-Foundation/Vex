/**
 * Binance USDⓈ-M perpetual 24 hour tickers, keyless and read only.
 *
 * Two public reads on `fapi.binance.com`:
 *
 *  - `/fapi/v1/ticker/24hr` with no symbol: every contract in one call,
 *    weight 40, cached for 60 seconds.
 *  - `/fapi/v1/exchangeInfo`: the contract list, cached for an hour. Only
 *    `PERPETUAL` contracts whose status is `TRADING` are kept; delivery
 *    contracts and settling or delisted perpetuals are not movers.
 *
 * A contract quoted in a multiple of its asset (`1000PEPEUSDT`) keeps its
 * price per quoted unit and carries the multiple, so the merge can compare it
 * with a spot market that quotes one PEPE.
 *
 * The asset class comes from Binance's own `underlyingType`: `COIN` is crypto,
 * anything else is left unclassified rather than guessed.
 */

import { z } from "zod";
import {
  buildTickerRow,
  splitUnitMultiplier,
  venueRows,
  type TickerRow,
  type VenueAnswer,
} from "../../lib/market-overview/ticker.js";
import { getCexPublicReader, unavailableFrom, type CexPublicReader } from "./read.js";

export const BINANCE_USDM_BASE_URL = "https://fapi.binance.com";
export const BINANCE_USDM_TICKERS_URL = `${BINANCE_USDM_BASE_URL}/fapi/v1/ticker/24hr`;
export const BINANCE_USDM_EXCHANGE_INFO_URL = `${BINANCE_USDM_BASE_URL}/fapi/v1/exchangeInfo`;
const CATALOGUE_TTL_MS = 60 * 60_000;

const tickersSchema = z.array(
  z.object({
    symbol: z.string(),
    lastPrice: z.string(),
    priceChangePercent: z.string(),
    quoteVolume: z.string(),
  }),
);

const exchangeInfoSchema = z.object({
  symbols: z.array(
    z.object({
      symbol: z.string(),
      status: z.string(),
      contractType: z.string(),
      baseAsset: z.string(),
      quoteAsset: z.string(),
      underlyingType: z.string().optional(),
    }),
  ),
});

interface Contract {
  readonly base: string;
  readonly quote: string;
  readonly unitMultiplier: number;
  readonly crypto: boolean;
}

export async function readBinanceUsdm(
  reader: CexPublicReader = getCexPublicReader(),
): Promise<VenueAnswer> {
  const catalogue = await reader.read({
    url: BINANCE_USDM_EXCHANGE_INFO_URL,
    schema: exchangeInfoSchema,
    ttlMs: CATALOGUE_TTL_MS,
  });
  if (!catalogue.ok) return unavailableFrom("binance-usdm", catalogue, reader.now());

  const tickers = await reader.read({ url: BINANCE_USDM_TICKERS_URL, schema: tickersSchema });
  if (!tickers.ok) return unavailableFrom("binance-usdm", tickers, reader.now());

  const contracts = new Map<string, Contract>();
  for (const s of catalogue.value.symbols) {
    if (s.status !== "TRADING" || s.contractType !== "PERPETUAL") continue;
    const unit = splitUnitMultiplier(s.baseAsset);
    contracts.set(s.symbol, {
      base: unit.base,
      quote: s.quoteAsset,
      unitMultiplier: unit.unitMultiplier,
      crypto: s.underlyingType === "COIN",
    });
  }

  const rows: TickerRow[] = [];
  for (const t of tickers.value) {
    const contract = contracts.get(t.symbol);
    if (contract === undefined) continue;
    const row = buildTickerRow({
      venue: "binance-usdm",
      kind: "perp",
      symbol: t.symbol,
      base: contract.base,
      quote: contract.quote,
      unitMultiplier: contract.unitMultiplier,
      last: Number(t.lastPrice),
      changePct24h: Number(t.priceChangePercent),
      quoteVolume24h: Number(t.quoteVolume),
      window: "rolling_24h",
      assetClass: contract.crypto ? "crypto" : "unclassified",
      observedAt: tickers.observedAt,
    });
    if (row !== undefined) rows.push(row);
  }
  return venueRows("binance-usdm", rows, tickers.observedAt);
}
