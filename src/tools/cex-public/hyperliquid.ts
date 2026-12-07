/**
 * Hyperliquid perpetuals and its stock exchange, READ ONLY.
 *
 * Every read is a keyless `POST /info` on `api.hyperliquid.xyz`. Nothing here
 * touches the exchange endpoint, signs anything or knows a wallet; Hyperliquid
 * trading code was removed from Vex and this does not bring it back.
 *
 *  - `{"type":"perpDexs"}`, cached for an hour: the builder-deployed perp
 *    exchanges. The one named `xyz` lists stocks, indices, commodities and
 *    currencies; if it is ever not named, only the main exchange is read.
 *  - `{"type":"metaAndAssetCtxs"}` for the main exchange, and with
 *    `"dex":"xyz"` for the stock exchange, each cached for 60 seconds. The
 *    universe and the contexts are aligned by index.
 *
 * The figures, measured live on 2026-12-07 (see `CexPublic.md`):
 *
 *  - The change is the mark price over `prevDayPx`. That price ROLLS, not
 *    the UTC day: BTC's 46121 sat by the 5 minute candle 24 hours earlier
 *    (45909 to 46088), not the 00:00 UTC open (46405). It moves in steps
 *    rather than every minute (the same 46285 at 14:38 and 14:43 UTC).
 *  - `dayNtlVlm` is the notional volume over the same rolling day.
 *
 * Delisted contracts are dropped. A `k` contract (`kPEPE`) is a thousand units.
 * Main exchange contracts are crypto; `xyz` contracts are `rwa`, because the
 * exchange lists stocks next to gold and the yen and its data does not tell
 * them apart.
 */

import { z } from "zod";
import {
  buildTickerRow,
  venueRows,
  type AssetClass,
  type TickerRow,
  type VenueAnswer,
} from "../../lib/market-overview/ticker.js";
import {
  getCexPublicReader,
  unavailableFrom,
  type CexPublicReader,
  type CexReadFailure,
} from "./read.js";

export const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";
export const HYPERLIQUID_STOCK_DEX = "xyz";
const CATALOGUE_TTL_MS = 60 * 60_000;
/** Hyperliquid perpetuals settle in USDC and are quoted in USD. */
const HYPERLIQUID_QUOTE = "USD";
const THOUSAND_UNIT_PREFIX = /^k([A-Z][A-Z0-9]*)$/;

export const HYPERLIQUID_PERP_DEXS_BODY = JSON.stringify({ type: "perpDexs" });

export function hyperliquidMetaBody(dex?: string): string {
  return JSON.stringify(dex === undefined ? { type: "metaAndAssetCtxs" } : { type: "metaAndAssetCtxs", dex });
}

const perpDexsSchema = z.array(z.object({ name: z.string() }).nullable());

const metaAndAssetCtxsSchema = z
  .tuple([
    z.object({
      universe: z.array(z.object({ name: z.string(), isDelisted: z.boolean().optional() })),
    }),
    z.array(
      z.object({
        markPx: z.string(),
        prevDayPx: z.string(),
        dayNtlVlm: z.string(),
      }),
    ),
  ])
  .refine(([meta, contexts]) => meta.universe.length === contexts.length, {
    message: "universe and contexts differ in length",
  });

async function readExchange(
  reader: CexPublicReader,
  dex: string | undefined,
): Promise<TickerRow[] | CexReadFailure> {
  const result = await reader.read({
    url: HYPERLIQUID_INFO_URL,
    method: "POST",
    body: hyperliquidMetaBody(dex),
    schema: metaAndAssetCtxsSchema,
  });
  if (!result.ok) return result;

  const [meta, contexts] = result.value;
  const prefix = dex === undefined ? "" : `${dex}:`;
  const assetClass: AssetClass = dex === undefined ? "crypto" : "rwa";
  const rows: TickerRow[] = [];
  meta.universe.forEach((asset, index) => {
    const context = contexts[index];
    if (asset.isDelisted === true || context === undefined) return;

    let base = asset.name.startsWith(prefix) ? asset.name.slice(prefix.length) : asset.name;
    let unitMultiplier = 1;
    const thousand = dex === undefined ? THOUSAND_UNIT_PREFIX.exec(base) : null;
    if (thousand?.[1] !== undefined) {
      base = thousand[1];
      unitMultiplier = 1000;
    }

    const mark = Number(context.markPx);
    const previous = Number(context.prevDayPx);
    const row = buildTickerRow({
      venue: "hyperliquid",
      kind: "perp",
      symbol: asset.name,
      base,
      quote: HYPERLIQUID_QUOTE,
      unitMultiplier,
      last: mark,
      changePct24h: previous > 0 ? ((mark - previous) / previous) * 100 : Number.NaN,
      quoteVolume24h: Number(context.dayNtlVlm),
      window: "rolling_24h",
      assetClass,
      observedAt: result.observedAt,
    });
    if (row !== undefined) rows.push(row);
  });
  return rows;
}

export async function readHyperliquid(
  reader: CexPublicReader = getCexPublicReader(),
): Promise<VenueAnswer> {
  const dexs = await reader.read({
    url: HYPERLIQUID_INFO_URL,
    method: "POST",
    body: HYPERLIQUID_PERP_DEXS_BODY,
    schema: perpDexsSchema,
    ttlMs: CATALOGUE_TTL_MS,
  });
  if (!dexs.ok) return unavailableFrom("hyperliquid", dexs, reader.now());

  const main = await readExchange(reader, undefined);
  if (!Array.isArray(main)) return unavailableFrom("hyperliquid", main, reader.now());

  const hasStockDex = dexs.value.some((dex) => dex?.name === HYPERLIQUID_STOCK_DEX);
  const stocks = hasStockDex ? await readExchange(reader, HYPERLIQUID_STOCK_DEX) : [];
  if (!Array.isArray(stocks)) return unavailableFrom("hyperliquid", stocks, reader.now());

  const rows = [...main, ...stocks];
  const observedAt = rows.reduce((latest, r) => Math.max(latest, r.observedAt), 0) || reader.now();
  return venueRows("hyperliquid", rows, observedAt);
}
