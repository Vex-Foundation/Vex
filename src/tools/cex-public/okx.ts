/**
 * OKX spot and perpetual swap tickers, keyless and read only.
 *
 * Public v5 reads on `www.okx.com`: `/api/v5/market/tickers?instType=SPOT`
 * and `?instType=SWAP`, each every instrument of its type in one call, cached
 * for 60 seconds. The instrument id carries base and quote (`BTC-USDT`,
 * `BTC-USDT-SWAP`), so no catalogue read is needed.
 *
 * Two conversions, both from OKX's own field definitions:
 *
 *  - OKX sends no percent change. It is computed from `open24h`, the price
 *    24 hours ago, so the window rolls like the other venues. (`sodUtc0`, the
 *    UTC-day open, is not used.)
 *  - `volCcy24h` is in the QUOTE currency on SPOT but in the BASE currency on
 *    SWAP, so on SWAP it is multiplied by the last price to give a quote
 *    volume that compares with every other venue's.
 *
 * One answer for both types: if either read fails, OKX is unavailable as a
 * whole.
 */

import { z } from "zod";
import {
  buildTickerRow,
  venueRows,
  type TickerRow,
  type VenueAnswer,
} from "../../lib/market-overview/ticker.js";
import {
  getCexPublicReader,
  unavailableFrom,
  type CexPublicReader,
  type CexReadFailure,
} from "./read.js";

export const OKX_BASE_URL = "https://www.okx.com";

type OkxInstType = "SPOT" | "SWAP";

export function okxTickersUrl(instType: OkxInstType): string {
  return `${OKX_BASE_URL}/api/v5/market/tickers?instType=${instType}`;
}

const tickersSchema = z.object({
  code: z.literal("0"),
  data: z.array(
    z.object({
      instId: z.string(),
      last: z.string(),
      open24h: z.string(),
      volCcy24h: z.string(),
    }),
  ),
});

function splitInstId(instId: string, instType: OkxInstType): { base: string; quote: string } | undefined {
  const parts = instId.split("-");
  if (instType === "SPOT" && parts.length === 2) {
    const [base, quote] = parts;
    if (base && quote) return { base, quote };
  }
  if (instType === "SWAP" && parts.length === 3 && parts[2] === "SWAP") {
    const [base, quote] = parts;
    if (base && quote) return { base, quote };
  }
  return undefined;
}

async function readType(
  reader: CexPublicReader,
  instType: OkxInstType,
): Promise<TickerRow[] | CexReadFailure> {
  const tickers = await reader.read({ url: okxTickersUrl(instType), schema: tickersSchema });
  if (!tickers.ok) return tickers;

  const rows: TickerRow[] = [];
  for (const t of tickers.value.data) {
    const pair = splitInstId(t.instId, instType);
    if (pair === undefined) continue;
    const last = Number(t.last);
    const open = Number(t.open24h);
    const volume = Number(t.volCcy24h);
    const row = buildTickerRow({
      venue: "okx",
      kind: instType === "SPOT" ? "spot" : "perp",
      symbol: t.instId,
      base: pair.base,
      quote: pair.quote,
      unitMultiplier: 1,
      last,
      changePct24h: open > 0 ? ((last - open) / open) * 100 : Number.NaN,
      quoteVolume24h: instType === "SPOT" ? volume : volume * last,
      window: "rolling_24h",
      assetClass: "crypto",
      observedAt: tickers.observedAt,
    });
    if (row !== undefined) rows.push(row);
  }
  return rows;
}

export async function readOkx(reader: CexPublicReader = getCexPublicReader()): Promise<VenueAnswer> {
  const spot = await readType(reader, "SPOT");
  if (!Array.isArray(spot)) return unavailableFrom("okx", spot, reader.now());
  const swap = await readType(reader, "SWAP");
  if (!Array.isArray(swap)) return unavailableFrom("okx", swap, reader.now());

  const rows = [...spot, ...swap];
  const observedAt = rows.reduce((latest, r) => Math.max(latest, r.observedAt), 0) || reader.now();
  return venueRows("okx", rows, observedAt);
}
