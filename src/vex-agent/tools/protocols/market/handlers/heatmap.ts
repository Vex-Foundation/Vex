import { MARKET_VENUES, type MarketVenue } from "../../../../../lib/market-overview/ticker.js";
import {
  heatmapResultSchema,
  MOVERS_SCOPES,
  type HeatmapCellView,
  type HeatmapResult,
  type MoversScope,
} from "../../../../../lib/market-overview/result-schema.js";
import { DEFAULT_MIN_QUOTE_VOLUME } from "../../../../market-overview/rank.js";
import {
  breadthOf,
  buildHeatmap,
  DEFAULT_HEATMAP_CELLS,
  MAX_HEATMAP_CELLS,
} from "../../../../market-overview/heatmap.js";
import { mergeByBase } from "../../../../market-overview/merge.js";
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

export async function marketHeatmapHandler(
  p: Record<string, unknown>,
  read: ReadMarketVenues = readMarketVenues,
) {
  const venueParam = str(p, "venue") || "merged";
  if (!(MOVERS_SCOPES as readonly string[]).includes(venueParam)) {
    return fail(`"venue" must be one of: ${MOVERS_SCOPES.join(", ")}.`);
  }
  const scope = venueParam as MoversScope;

  const cellCount = num(p, "limit") ?? DEFAULT_HEATMAP_CELLS;
  if (!Number.isInteger(cellCount) || cellCount < 1 || cellCount > MAX_HEATMAP_CELLS) {
    return fail(`"limit" must be a whole number between 1 and ${MAX_HEATMAP_CELLS}.`);
  }
  const minVolume24h = num(p, "minVolume24h") ?? DEFAULT_MIN_QUOTE_VOLUME;
  if (!Number.isFinite(minVolume24h) || minVolume24h < 0) {
    return fail(`"minVolume24h" must be a number of 0 or more.`);
  }
  const includeStocks = bool(p, "includeStocks") ?? false;

  const venues: readonly MarketVenue[] = scope === "merged" ? MARKET_VENUES : [scope];
  const snapshot = await read(venues);
  const rows = rowsOf(snapshot);

  let cells: HeatmapCellView[];
  let breadth;
  if (scope === "merged") {
    // One cell per asset: the volume floor applies to its volume across
    // venues, and its colour is its deepest market's change, as on the movers.
    const top = mergeByBase(rows, { includeStocks })
      .filter((m) => m.quoteVolume24h >= minVolume24h)
      .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h || a.key.localeCompare(b.key))
      .slice(0, cellCount);
    breadth = breadthOf(top);
    const total = breadth.totalQuoteVolume24h;
    cells = top.flatMap((m) => {
      const view = moverFromMerged(m, rows);
      return view === undefined ? [] : [{ ...view, weight: total > 0 ? m.quoteVolume24h / total : 0 }];
    });
  } else {
    const map = buildHeatmap(rows, { minQuoteVolume: minVolume24h, includeStocks, cells: cellCount });
    breadth = map.breadth;
    cells = map.cells.map((c) => ({ ...moverFromRow(c.row), weight: c.weight }));
  }

  const statuses = snapshot.answers.map(venueStatusOf);
  const result: HeatmapResult = heatmapResultSchema.parse({
    scope,
    includeStocks,
    minVolume24h,
    cells,
    breadth,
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
