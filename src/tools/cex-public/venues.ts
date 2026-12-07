/**
 * Every venue at once, each answering for itself.
 *
 * The venues are read in parallel (each host still sees one read at a time,
 * through the shared reader). The answer names EVERY venue that was asked
 * for, in a fixed order: one with rows, or one that is unavailable with its
 * reason. A venue that failed is never left out, so a page or a tool can
 * always say which venue is missing instead of quietly showing fewer rows.
 */

import {
  MARKET_VENUES,
  venueUnavailable,
  type MarketVenue,
  type VenueAnswer,
} from "../../lib/market-overview/ticker.js";
import { readBinanceSpot } from "./binance-spot.js";
import { readBinanceUsdm } from "./binance-usdm.js";
import { readBybit } from "./bybit.js";
import { readHyperliquid } from "./hyperliquid.js";
import { readLighter } from "./lighter.js";
import { readOkx } from "./okx.js";
import { getCexPublicReader, type CexPublicReader } from "./read.js";

export type VenueReader = (reader: CexPublicReader) => Promise<VenueAnswer>;

export const VENUE_READERS: Readonly<Record<MarketVenue, VenueReader>> = {
  "binance-spot": (reader) => readBinanceSpot(reader),
  "binance-usdm": (reader) => readBinanceUsdm(reader),
  bybit: (reader) => readBybit(reader),
  okx: (reader) => readOkx(reader),
  lighter: (reader) => readLighter(reader),
  hyperliquid: (reader) => readHyperliquid(reader),
};

export interface VenuesSnapshot {
  /** One answer per venue asked for, in `MARKET_VENUES` order. */
  readonly answers: readonly VenueAnswer[];
  /** When the last answer arrived. */
  readonly observedAt: number;
}

export interface ReadVenuesOptions {
  readonly reader?: CexPublicReader;
  /** The venues to read; every venue when omitted. */
  readonly venues?: readonly MarketVenue[];
  /** Replaces a venue's reader, for tests. */
  readonly readers?: Partial<Record<MarketVenue, VenueReader>>;
}

export async function readVenues(options: ReadVenuesOptions = {}): Promise<VenuesSnapshot> {
  const reader = options.reader ?? getCexPublicReader();
  const wanted = new Set(options.venues ?? MARKET_VENUES);
  const venues = MARKET_VENUES.filter((venue) => wanted.has(venue));

  const answers = await Promise.all(
    venues.map(async (venue): Promise<VenueAnswer> => {
      const read = options.readers?.[venue] ?? VENUE_READERS[venue];
      try {
        const answer = await read(reader);
        // A reader answering for another venue would hide this one.
        return answer.venue === venue
          ? answer
          : venueUnavailable(venue, "invalid", "the read answered for another venue", reader.now());
      } catch {
        return venueUnavailable(venue, "invalid", "the read failed unexpectedly", reader.now());
      }
    }),
  );
  const observedAt = answers.reduce((latest, a) => Math.max(latest, a.observedAt), 0) || reader.now();
  return { answers, observedAt };
}
