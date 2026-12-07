import { MARKET_VENUES, type MarketVenue } from "../../../../../lib/market-overview/ticker.js";
import {
  MOVERS_SCOPES,
  topMoversResultSchema,
  type MoversScope,
  type TopMoversResult,
} from "../../../../../lib/market-overview/result-schema.js";
import { DEFAULT_MIN_QUOTE_VOLUME, MAX_MOVERS, rankMovers } from "../../../../market-overview/rank.js";
import { rankMerged } from "../../../../market-overview/merge.js";
import { bool, fail, num, ok, str } from "../../handler-helpers.js";
import {
  moverFromMerged,
  moverFromRow,
  readMarketVenues,
  rowsOf,
  unavailableNote,
  venueStatusOf,
  type ReadMarketVenues,
} from "../movers.js";

export const TOP_MOVERS_DEFAULT_LIMIT = 10;

export async function marketTopMoversHandler(
  p: Record<string, unknown>,
  read: ReadMarketVenues = readMarketVenues,
) {
  const venueParam = str(p, "venue") || "merged";
  if (!(MOVERS_SCOPES as readonly string[]).includes(venueParam)) {
    return fail(`"venue" must be one of: ${MOVERS_SCOPES.join(", ")}.`);
  }
  const scope = venueParam as MoversScope;

  const limit = num(p, "limit") ?? TOP_MOVERS_DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_MOVERS) {
    return fail(`"limit" must be a whole number between 1 and ${MAX_MOVERS}.`);
  }
  const minVolume24h = num(p, "minVolume24h") ?? DEFAULT_MIN_QUOTE_VOLUME;
  if (!Number.isFinite(minVolume24h) || minVolume24h < 0) {
    return fail(`"minVolume24h" must be a number of 0 or more.`);
  }
  const includeStocks = bool(p, "includeStocks") ?? false;

  const venues: readonly MarketVenue[] = scope === "merged" ? MARKET_VENUES : [scope];
  const snapshot = await read(venues);
  const rows = rowsOf(snapshot);
  const filter = { minQuoteVolume: minVolume24h, includeStocks, limit };

  let gainers;
  let losers;
  if (scope === "merged") {
    const lists = rankMerged(rows, filter);
    gainers = lists.gainers.map((m) => moverFromMerged(m, rows)).filter((r) => r !== undefined);
    losers = lists.losers.map((m) => moverFromMerged(m, rows)).filter((r) => r !== undefined);
  } else {
    const lists = rankMovers(rows, filter);
    gainers = lists.gainers.map(moverFromRow);
    losers = lists.losers.map(moverFromRow);
  }

  const statuses = snapshot.answers.map(venueStatusOf);
  const result: TopMoversResult = topMoversResultSchema.parse({
    scope,
    includeStocks,
    minVolume24h,
    gainers,
    losers,
    venues: statuses,
    observedAt: snapshot.observedAt,
  });
  const note = unavailableNote(statuses);
  return ok({
    ...result,
    window:
      "24 hour figures as each venue defines them: every venue here rolls its window rather than resetting at 00:00 UTC, but not all start exactly 24 hours back.",
    ...(note === undefined ? {} : { unavailableNote: note }),
  });
}
