/**
 * Bybit spot and linear perpetual tickers, keyless and read only.
 *
 * Public v5 reads on `api.bybit.com`:
 *
 *  - `/v5/market/tickers?category=spot` and `?category=linear`: every
 *    market of the category in one call, cached for 60 seconds.
 *  - `/v5/market/instruments-info` for both categories, cached for an hour.
 *    Linear is paged by `nextPageCursor`; spot answers in one page. It says
 *    which markets are `Trading`, which linear contracts are perpetual, and
 *    how a symbol splits into base and quote.
 *
 * Bybit sends `price24hPcnt` as a FRACTION (`0.0123` is 1.23%), so it is
 * multiplied by 100 here. `turnover24h` is the quote volume. The window rolls
 * over the last 24 hours.
 *
 * One answer for both categories: if either read fails, Bybit is unavailable
 * as a whole, so a page never shows Bybit spot as if it were all of Bybit.
 */

import { z } from "zod";
import {
  buildTickerRow,
  splitUnitMultiplier,
  venueRows,
  type MarketKind,
  type TickerRow,
  type VenueAnswer,
} from "../../lib/market-overview/ticker.js";
import {
  getCexPublicReader,
  unavailableFrom,
  type CexPublicReader,
  type CexReadFailure,
} from "./read.js";

export const BYBIT_BASE_URL = "https://api.bybit.com";
const CATALOGUE_TTL_MS = 60 * 60_000;
const INSTRUMENTS_PAGE_LIMIT = 1000;
/** A ceiling on cursor pages, so a looping cursor cannot loop the reader. */
const MAX_INSTRUMENT_PAGES = 10;

type BybitCategory = "spot" | "linear";

export function bybitTickersUrl(category: BybitCategory): string {
  return `${BYBIT_BASE_URL}/v5/market/tickers?category=${category}`;
}

export function bybitInstrumentsUrl(category: BybitCategory, cursor?: string): string {
  const url = new URL(`${BYBIT_BASE_URL}/v5/market/instruments-info`);
  url.searchParams.set("category", category);
  if (category === "linear") url.searchParams.set("limit", String(INSTRUMENTS_PAGE_LIMIT));
  if (cursor !== undefined) url.searchParams.set("cursor", cursor);
  return url.toString();
}

function envelope<T extends z.ZodType>(result: T) {
  return z.object({ retCode: z.literal(0), result });
}

const tickersSchema = envelope(
  z.object({
    list: z.array(
      z.object({
        symbol: z.string(),
        lastPrice: z.string(),
        price24hPcnt: z.string(),
        turnover24h: z.string(),
      }),
    ),
  }),
);

const instrumentsSchema = envelope(
  z.object({
    list: z.array(
      z.object({
        symbol: z.string(),
        baseCoin: z.string(),
        quoteCoin: z.string(),
        status: z.string(),
        contractType: z.string().optional(),
      }),
    ),
    nextPageCursor: z.string().optional(),
  }),
);

interface Instrument {
  readonly base: string;
  readonly quote: string;
  readonly unitMultiplier: number;
}

type Catalogue = Map<string, Instrument>;

async function readCatalogue(
  reader: CexPublicReader,
  category: BybitCategory,
): Promise<Catalogue | CexReadFailure> {
  const catalogue: Catalogue = new Map();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_INSTRUMENT_PAGES; page += 1) {
    const result = await reader.read({
      url: bybitInstrumentsUrl(category, cursor),
      schema: instrumentsSchema,
      ttlMs: CATALOGUE_TTL_MS,
    });
    if (!result.ok) return result;
    for (const i of result.value.result.list) {
      if (i.status !== "Trading") continue;
      if (category === "linear" && i.contractType !== "LinearPerpetual") continue;
      const unit =
        category === "linear"
          ? splitUnitMultiplier(i.baseCoin)
          : { base: i.baseCoin, unitMultiplier: 1 };
      catalogue.set(i.symbol, { base: unit.base, quote: i.quoteCoin, unitMultiplier: unit.unitMultiplier });
    }
    const next = result.value.result.nextPageCursor;
    if (category === "spot" || next === undefined || next.length === 0 || next === cursor) break;
    cursor = next;
  }
  return catalogue;
}

async function readCategory(
  reader: CexPublicReader,
  category: BybitCategory,
): Promise<TickerRow[] | CexReadFailure> {
  const catalogue = await readCatalogue(reader, category);
  if (!(catalogue instanceof Map)) return catalogue;

  const tickers = await reader.read({ url: bybitTickersUrl(category), schema: tickersSchema });
  if (!tickers.ok) return tickers;

  const kind: MarketKind = category === "spot" ? "spot" : "perp";
  const rows: TickerRow[] = [];
  for (const t of tickers.value.result.list) {
    const instrument = catalogue.get(t.symbol);
    if (instrument === undefined) continue;
    const row = buildTickerRow({
      venue: "bybit",
      kind,
      symbol: t.symbol,
      base: instrument.base,
      quote: instrument.quote,
      unitMultiplier: instrument.unitMultiplier,
      last: Number(t.lastPrice),
      changePct24h: Number(t.price24hPcnt) * 100,
      quoteVolume24h: Number(t.turnover24h),
      window: "rolling_24h",
      assetClass: "crypto",
      observedAt: tickers.observedAt,
    });
    if (row !== undefined) rows.push(row);
  }
  return rows;
}

export async function readBybit(
  reader: CexPublicReader = getCexPublicReader(),
): Promise<VenueAnswer> {
  const spot = await readCategory(reader, "spot");
  if (!Array.isArray(spot)) return unavailableFrom("bybit", spot, reader.now());
  const linear = await readCategory(reader, "linear");
  if (!Array.isArray(linear)) return unavailableFrom("bybit", linear, reader.now());

  const rows = [...spot, ...linear];
  const observedAt = rows.reduce((latest, r) => Math.max(latest, r.observedAt), 0) || reader.now();
  return venueRows("bybit", rows, observedAt);
}
