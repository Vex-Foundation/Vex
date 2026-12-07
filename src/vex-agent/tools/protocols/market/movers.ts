/**
 * The pieces every `market` tool shares: reading the venues, naming each
 * venue's answer, and the view of one mover row.
 *
 * Every read goes through the shared keyless reader, so the tools and the
 * Market overview page reuse one 60 second cache and never poll a venue
 * twice.
 */

import type { MarketVenue, TickerRow, VenueAnswer } from "../../../../lib/market-overview/ticker.js";
import type { MoverRow, VenueStatus } from "../../../../lib/market-overview/result-schema.js";
import { readVenues, type VenuesSnapshot } from "../../../../tools/cex-public/venues.js";
import type { MergedMarket } from "../../../market-overview/merge.js";

export type ReadMarketVenues = (venues?: readonly MarketVenue[]) => Promise<VenuesSnapshot>;

export const readMarketVenues: ReadMarketVenues = (venues) =>
  readVenues(venues === undefined ? {} : { venues });

export function venueStatusOf(answer: VenueAnswer): VenueStatus {
  if (answer.status === "ok") return { venue: answer.venue, status: "ok", observedAt: answer.observedAt };
  return {
    venue: answer.venue,
    status: "unavailable",
    reason: answer.reason,
    detail: answer.detail,
    ...(answer.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: answer.retryAfterSeconds }),
    observedAt: answer.observedAt,
  };
}

export function rowsOf(snapshot: VenuesSnapshot): TickerRow[] {
  return snapshot.answers.flatMap((a) => (a.status === "ok" ? a.rows : []));
}

export function moverFromRow(row: TickerRow): MoverRow {
  return {
    base: row.base,
    venue: row.venue,
    symbol: row.symbol,
    kind: row.kind,
    quote: row.quote,
    assetClass: row.assetClass,
    price: row.last / row.unitMultiplier,
    changePct24h: row.changePct24h,
    quoteVolume24h: row.quoteVolume24h,
    otherVenues: [],
    maxPriceGapPct: null,
    observedAt: row.observedAt,
  };
}

export function moverFromMerged(merged: MergedMarket, rows: readonly TickerRow[]): MoverRow | undefined {
  const deepest = merged.markets[0];
  if (deepest === undefined) return undefined;
  const source = rows.find((r) => r.venue === deepest.venue && r.symbol === deepest.symbol);
  return {
    base: merged.base,
    venue: deepest.venue,
    symbol: deepest.symbol,
    kind: deepest.kind,
    quote: deepest.quote,
    assetClass: source?.assetClass ?? (merged.group === "stock" ? "rwa" : "crypto"),
    price: merged.price,
    changePct24h: merged.changePct24h,
    quoteVolume24h: merged.quoteVolume24h,
    otherVenues: merged.venues.filter((v) => v !== deepest.venue),
    maxPriceGapPct: merged.maxPriceGapPct,
    observedAt: deepest.observedAt,
  };
}

/** One sentence naming the venues that did not answer, or undefined. */
export function unavailableNote(statuses: readonly VenueStatus[]): string | undefined {
  const down = statuses.filter((s) => s.status === "unavailable");
  if (down.length === 0) return undefined;
  const list = down.map((s) => `${s.venue} (${s.reason ?? "unavailable"})`).join(", ");
  return `Not included because the venue did not answer from this machine: ${list}. Say so when you report these results; do not present them as covering every venue.`;
}
