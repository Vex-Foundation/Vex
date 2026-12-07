/**
 * The market overview's one ticker row, and what a venue answers with.
 *
 * ONE definition for every reader: the keyless venue clients in
 * `src/tools/cex-public/` produce rows, the ranking in
 * `src/vex-agent/market-overview/` consumes them, and the app's main process
 * and renderer parse them across IPC. Pure by construction: imports only
 * `zod`, so the renderer may hold it.
 *
 * A venue never throws at its caller. It answers with rows, or it answers
 * `unavailable` with the reason, so a page or a tool can say which venue is
 * missing instead of quietly showing fewer rows.
 */

import { z } from "zod";

/**
 * One source per public read surface. Binance spot and USDⓈ-M are separate
 * hosts and can be refused separately; Bybit and OKX each serve spot and
 * perpetuals from one host, so each is one source with both kinds.
 */
export const MARKET_VENUES = [
  "binance-spot",
  "binance-usdm",
  "bybit",
  "okx",
  "lighter",
  "hyperliquid",
] as const;
export type MarketVenue = (typeof MARKET_VENUES)[number];

export const MARKET_KINDS = ["spot", "perp"] as const;
export type MarketKind = (typeof MARKET_KINDS)[number];

/**
 * How the venue defines its "24h" figures. Most venues roll a window over the
 * last 24 hours; a venue that resets at 00:00 UTC is `utc_day`, and the two
 * are not comparable minute for minute.
 */
export const TICKER_WINDOWS = ["rolling_24h", "utc_day"] as const;
export type TickerWindow = (typeof TICKER_WINDOWS)[number];

/**
 * What the contract tracks, as far as the venue's own data says.
 *
 * - `crypto`: a crypto asset.
 * - `stock`: a single-company equity contract on a reviewed list.
 * - `rwa`: another real-world contract (indices, commodities, currencies, or
 *   stocks on a venue that does not tell them apart).
 * - `unclassified`: the venue gives no class and no reviewed list covers it.
 */
export const ASSET_CLASSES = ["crypto", "stock", "rwa", "unclassified"] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];

/** Why a venue did not answer with rows. */
export const UNAVAILABLE_REASONS = [
  "geo_blocked",
  "rate_limited",
  "timeout",
  "network",
  "http",
  "invalid",
] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

const finite = z.number().refine(Number.isFinite, "must be finite");
const symbolText = z.string().min(1).max(64);

export const tickerRowSchema = z
  .object({
    venue: z.enum(MARKET_VENUES),
    kind: z.enum(MARKET_KINDS),
    /** The venue's own market symbol, as it names the market. */
    symbol: symbolText,
    /** The asset itself, with any unit prefix such as `1000` removed. */
    base: symbolText,
    quote: symbolText,
    /** How many units of `base` one quoted unit is: 1000 for `1000PEPE`. */
    unitMultiplier: finite.positive(),
    /** Last price of one quoted unit (so of 1000 PEPE for `1000PEPE`). */
    last: finite.positive(),
    changePct24h: finite,
    quoteVolume24h: finite.nonnegative(),
    window: z.enum(TICKER_WINDOWS),
    assetClass: z.enum(ASSET_CLASSES),
    /** Epoch milliseconds when this machine read the row. */
    observedAt: z.number().int().nonnegative(),
  })
  .strict();
export type TickerRow = z.infer<typeof tickerRowSchema>;

export const venueAnswerSchema = z.discriminatedUnion("status", [
  z
    .object({
      venue: z.enum(MARKET_VENUES),
      status: z.literal("ok"),
      rows: z.array(tickerRowSchema),
      observedAt: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      venue: z.enum(MARKET_VENUES),
      status: z.literal("unavailable"),
      reason: z.enum(UNAVAILABLE_REASONS),
      /** Short, provider-free description, such as `HTTP 503`. */
      detail: z.string().max(200),
      /** What the venue asked for in `Retry-After`, when it did. */
      retryAfterSeconds: z.number().int().nonnegative().optional(),
      observedAt: z.number().int().nonnegative(),
    })
    .strict(),
]);
export type VenueAnswer = z.infer<typeof venueAnswerSchema>;
export type VenueRowsAnswer = Extract<VenueAnswer, { status: "ok" }>;
export type VenueUnavailableAnswer = Extract<VenueAnswer, { status: "unavailable" }>;

export function venueRows(
  venue: MarketVenue,
  rows: readonly TickerRow[],
  observedAt: number,
): VenueRowsAnswer {
  return { venue, status: "ok", rows: [...rows], observedAt };
}

export function venueUnavailable(
  venue: MarketVenue,
  reason: UnavailableReason,
  detail: string,
  observedAt: number,
  retryAfterSeconds?: number,
): VenueUnavailableAnswer {
  return {
    venue,
    status: "unavailable",
    reason,
    detail: detail.slice(0, 200),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    observedAt,
  };
}

/**
 * A row, or nothing when the venue's numbers do not make one: a zero or
 * missing price, a negative volume or a change that is not a number. A venue
 * lists such rows for pairs that have not traded, and they are not markets a
 * mover list can rank.
 */
export function buildTickerRow(candidate: TickerRow): TickerRow | undefined {
  const parsed = tickerRowSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

const NUMERIC_UNIT_PREFIX = /^(100|1000|10000|100000|1000000)([A-Z][A-Z0-9]*)$/;
const MILLION_UNIT_PREFIX = /^1M([A-Z][A-Z0-9]+)$/;

/**
 * A contract quoted in a multiple of its asset, such as `1000PEPE` or
 * `1MBABYDOGE`, split into the asset and the multiple. Anything else is its
 * own asset with a multiple of 1, so `1INCH` stays `1INCH`.
 */
export function splitUnitMultiplier(base: string): { base: string; unitMultiplier: number } {
  const numeric = NUMERIC_UNIT_PREFIX.exec(base);
  if (numeric?.[1] !== undefined && numeric[2] !== undefined) {
    return { base: numeric[2], unitMultiplier: Number(numeric[1]) };
  }
  const million = MILLION_UNIT_PREFIX.exec(base);
  if (million?.[1] !== undefined) return { base: million[1], unitMultiplier: 1_000_000 };
  return { base, unitMultiplier: 1 };
}
