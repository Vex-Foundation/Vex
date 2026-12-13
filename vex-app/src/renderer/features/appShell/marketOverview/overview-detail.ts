/**
 * An Overview row (a heatmap tile or a mover) as the token modal shows it,
 * from the figures the row already carries. Nothing here reads or fetches.
 *
 * What a row has: the deepest market's price and kind, the 24 hour change,
 * the quote volume (on a merged list every venue's together), the other
 * venues that list it by name, and how far the furthest one's price sits.
 * What it does not have, and the modal therefore leaves out: the token's
 * name, each other venue's own price or volume, and a 24 hour high and low.
 */

import type { MoverRow } from "@vex-lib/market-overview/result-schema.js";
import { priceParts } from "../../../lib/price-subscript.js";
import type { TokenDetail } from "../tokenDetail/TokenDetailDialog.js";
import type { WatchTarget } from "../tokenDetail/useWatchToggle.js";
import { marketWords, venueName, volumeText } from "./overview-format.js";

type OverviewRow = Pick<
  MoverRow,
  "base" | "venue" | "symbol" | "kind" | "price" | "changePct24h" | "quoteVolume24h" | "otherVenues" | "maxPriceGapPct" | "observedAt"
>;

export function overviewDetail(row: OverviewRow, share: number | null, merged: boolean): TokenDetail {
  const price = priceParts(row.price);
  const venues = [
    {
      name: venueName(row.venue),
      figure: merged && row.otherVenues.length > 0 ? `${price.text}, deepest` : price.text,
    },
    ...row.otherVenues.map((venue) => ({ name: venueName(venue), figure: null })),
  ];
  return {
    ticker: row.base,
    name: null,
    source: `${marketWords(row.venue, row.symbol)}, ${row.kind === "perp" ? "perpetual" : "spot"}`,
    price,
    changePct: row.changePct24h,
    volume24hUsd: row.quoteVolume24h,
    share,
    venues,
    venuesNote:
      merged && row.maxPriceGapPct !== null && row.otherVenues.length > 0
        ? `The furthest venue's price is ${row.maxPriceGapPct.toFixed(2)}% from the deepest's. The 24h volume, ${volumeText(row.quoteVolume24h)}, is every venue's together.`
        : null,
    high24h: null,
    low24h: null,
    updatedAt: row.observedAt,
  };
}

/**
 * What the Watchlist can follow for an Overview row. The Watchlist follows
 * DEX tokens by address and Lighter markets by name; an exchange row carries
 * no token address, so a coin Lighter lists is followed as its Lighter Core
 * market (perps are named by their base there), and any other is not offered.
 */
export function overviewWatchTarget(row: Pick<MoverRow, "base" | "venue" | "symbol" | "otherVenues">): WatchTarget {
  if (row.venue === "lighter") return { kind: "lighter", environment: "core", market: row.symbol };
  if (row.otherVenues.includes("lighter")) return { kind: "lighter", environment: "core", market: row.base };
  return {
    kind: "none",
    reason: `The Watchlist follows DEX tokens by address and Lighter markets, and ${row.base} is not on Lighter here. Follow it from the Watchlist page by its token address.`,
  };
}
