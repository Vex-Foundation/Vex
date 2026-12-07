/**
 * Binance spot 24 hour tickers, keyless and read only.
 *
 * Two public reads on `data-api.binance.vision`, Binance's market-data-only
 * host:
 *
 *  - `/api/v3/ticker/24hr` with no symbol: every pair in one call. It weighs
 *    80 of the IP's 6000-a-minute budget, so it is cached for 60 seconds.
 *  - `/api/v3/exchangeInfo`: the catalogue, cached for an hour. It is what
 *    says which pairs are TRADING (the ticker also lists halted and delisted
 *    pairs) and how a symbol splits into base and quote, which cannot be
 *    guessed from `BTCUSDT` alone.
 *
 * Binance's 24 hour figures roll over the last 24 hours.
 */

import { z } from "zod";
import {
  buildTickerRow,
  venueRows,
  type TickerRow,
  type VenueAnswer,
} from "../../lib/market-overview/ticker.js";
import { getCexPublicReader, unavailableFrom, type CexPublicReader } from "./read.js";

export const BINANCE_SPOT_BASE_URL = "https://data-api.binance.vision";
export const BINANCE_SPOT_TICKERS_URL = `${BINANCE_SPOT_BASE_URL}/api/v3/ticker/24hr`;
export const BINANCE_SPOT_EXCHANGE_INFO_URL = `${BINANCE_SPOT_BASE_URL}/api/v3/exchangeInfo`;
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
      baseAsset: z.string(),
      quoteAsset: z.string(),
    }),
  ),
});

export async function readBinanceSpot(
  reader: CexPublicReader = getCexPublicReader(),
): Promise<VenueAnswer> {
  const catalogue = await reader.read({
    url: BINANCE_SPOT_EXCHANGE_INFO_URL,
    schema: exchangeInfoSchema,
    ttlMs: CATALOGUE_TTL_MS,
  });
  if (!catalogue.ok) return unavailableFrom("binance-spot", catalogue, reader.now());

  const tickers = await reader.read({ url: BINANCE_SPOT_TICKERS_URL, schema: tickersSchema });
  if (!tickers.ok) return unavailableFrom("binance-spot", tickers, reader.now());

  const trading = new Map<string, { base: string; quote: string }>();
  for (const s of catalogue.value.symbols) {
    if (s.status === "TRADING") trading.set(s.symbol, { base: s.baseAsset, quote: s.quoteAsset });
  }

  const rows: TickerRow[] = [];
  for (const t of tickers.value) {
    const pair = trading.get(t.symbol);
    if (pair === undefined) continue;
    const row = buildTickerRow({
      venue: "binance-spot",
      kind: "spot",
      symbol: t.symbol,
      base: pair.base,
      quote: pair.quote,
      unitMultiplier: 1,
      last: Number(t.lastPrice),
      changePct24h: Number(t.priceChangePercent),
      quoteVolume24h: Number(t.quoteVolume),
      window: "rolling_24h",
      assetClass: "crypto",
      observedAt: tickers.observedAt,
    });
    if (row !== undefined) rows.push(row);
  }
  return venueRows("binance-spot", rows, tickers.observedAt);
}
