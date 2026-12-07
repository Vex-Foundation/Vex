/**
 * The market overview tool results, one definition for every reader.
 *
 * The agent tools in `src/vex-agent/tools/protocols/market/` produce these
 * results; the chat cards in the renderer parse a tool act's output with the
 * same schemas and draw nothing when it does not parse, so a card can never
 * show a figure the tool did not return. Pure by construction: imports only
 * `zod` and the ticker contract beside it.
 */

import { z } from "zod";
import { ASSET_CLASSES, MARKET_KINDS, MARKET_VENUES, UNAVAILABLE_REASONS } from "./ticker.js";

/** The most markets a lookup lists; the rest are counted, not shown. */
export const LOOKUP_MAX_MARKETS = 8;

const finite = z.number().refine(Number.isFinite, "must be finite");
const venue = z.enum(MARKET_VENUES);

/** One venue's part in an answer: it answered, or why it did not. */
export const venueStatusSchema = z
  .object({
    venue,
    status: z.enum(["ok", "unavailable"]),
    reason: z.enum(UNAVAILABLE_REASONS).optional(),
    detail: z.string().max(200).optional(),
    retryAfterSeconds: z.number().int().nonnegative().optional(),
    observedAt: z.number().int().nonnegative(),
  })
  .strict();
export type VenueStatus = z.infer<typeof venueStatusSchema>;

/** `merged` lists every venue at once; a venue id lists that venue alone. */
export const MOVERS_SCOPES = ["merged", ...MARKET_VENUES] as const;
export type MoversScope = (typeof MOVERS_SCOPES)[number];

export const moverRowSchema = z
  .object({
    base: z.string().min(1).max(64),
    /** The market the figures come from: on a merged list, the deepest. */
    venue,
    symbol: z.string().min(1).max(64),
    kind: z.enum(MARKET_KINDS),
    quote: z.string().min(1).max(64),
    assetClass: z.enum(ASSET_CLASSES),
    /** Price of one unit of the asset. */
    price: finite.positive(),
    changePct24h: finite,
    /** On a merged list, every market's quote volume together. */
    quoteVolume24h: finite.nonnegative(),
    /** The other venues that list it, on a merged list. */
    otherVenues: z.array(venue),
    /** How far the furthest venue's price sits from this one, on a merged list. */
    maxPriceGapPct: finite.nonnegative().nullable(),
    observedAt: z.number().int().nonnegative(),
  })
  .strict();
export type MoverRow = z.infer<typeof moverRowSchema>;

export const topMoversResultSchema = z
  .object({
    scope: z.enum(MOVERS_SCOPES),
    includeStocks: z.boolean(),
    minVolume24h: finite.nonnegative(),
    gainers: z.array(moverRowSchema).max(25),
    losers: z.array(moverRowSchema).max(25),
    venues: z.array(venueStatusSchema),
    observedAt: z.number().int().nonnegative(),
  })
  .strict();
export type TopMoversResult = z.infer<typeof topMoversResultSchema>;

export const heatmapCellSchema = moverRowSchema
  .extend({
    /** This cell's share of the volume shown, 0 to 1. */
    weight: finite.min(0).max(1),
  })
  .strict();
export type HeatmapCellView = z.infer<typeof heatmapCellSchema>;

export const breadthSchema = z
  .object({
    up: z.number().int().nonnegative(),
    down: z.number().int().nonnegative(),
    flat: z.number().int().nonnegative(),
    /** The change weighted by quote volume; null when there are no cells. */
    volumeWeightedChangePct: finite.nullable(),
    totalQuoteVolume24h: finite.nonnegative(),
  })
  .strict();

export const heatmapResultSchema = z
  .object({
    scope: z.enum(MOVERS_SCOPES),
    includeStocks: z.boolean(),
    minVolume24h: finite.nonnegative(),
    cells: z.array(heatmapCellSchema).max(100),
    breadth: breadthSchema,
    venues: z.array(venueStatusSchema),
    observedAt: z.number().int().nonnegative(),
  })
  .strict();
export type HeatmapResult = z.infer<typeof heatmapResultSchema>;

const issuerText = z.string().max(96).nullable();

export const lookupExchangeMarketSchema = z
  .object({
    type: z.literal("exchange"),
    venue,
    kind: z.enum(MARKET_KINDS),
    symbol: z.string().min(1).max(64),
    base: z.string().min(1).max(64),
    quote: z.string().min(1).max(64),
    assetClass: z.enum(ASSET_CLASSES),
    /** Price of one unit of the asset. */
    price: finite.positive(),
    changePct24h: finite,
    volume24hUsd: finite.nonnegative(),
    observedAt: z.number().int().nonnegative(),
  })
  .strict();

export const lookupPoolMarketSchema = z
  .object({
    type: z.literal("pool"),
    chainId: z.string().min(1).max(64),
    dexId: z.string().min(1).max(64),
    pairAddress: z.string().min(1).max(128),
    tokenAddress: z.string().min(1).max(128),
    symbol: z.string().max(32).nullable(),
    name: issuerText,
    quoteSymbol: z.string().max(32).nullable(),
    priceUsd: finite.positive().nullable(),
    liquidityUsd: finite.nonnegative(),
    volume24hUsd: finite.nonnegative().nullable(),
  })
  .strict();

export const lookupMarketSchema = z.discriminatedUnion("type", [
  lookupExchangeMarketSchema,
  lookupPoolMarketSchema,
]);
export type LookupMarketView = z.infer<typeof lookupMarketSchema>;

export const lookupResultSchema = z
  .object({
    query: z.string().min(1).max(128),
    queryKind: z.enum(["address", "text"]),
    symbol: z.string().min(1).max(64).nullable(),
    exchangeMatch: z.literal("symbol"),
    markets: z.array(lookupMarketSchema).max(LOOKUP_MAX_MARKETS),
    omittedMarkets: z.number().int().nonnegative(),
    primary: z.object({ market: lookupMarketSchema, reason: z.string().min(1).max(300) }).strict().nullable(),
    sameSymbolTokens: z.array(
      z
        .object({
          chainId: z.string().min(1).max(64),
          tokenAddress: z.string().min(1).max(128),
          name: issuerText,
          liquidityUsd: finite.nonnegative(),
        })
        .strict(),
    ),
    venues: z.array(
      z
        .object({
          venue,
          status: z.enum(["ok", "unavailable"]),
          reason: z.enum(UNAVAILABLE_REASONS).optional(),
        })
        .strict(),
    ),
    pools: z.discriminatedUnion("status", [
      z
        .object({
          status: z.literal("ok"),
          providerCapped: z.boolean(),
          belowLiquidityFloor: z.number().int().nonnegative(),
        })
        .strict(),
      z.object({ status: z.literal("unavailable"), detail: z.string().max(300) }).strict(),
    ]),
  })
  .strict();
export type LookupResultView = z.infer<typeof lookupResultSchema>;
