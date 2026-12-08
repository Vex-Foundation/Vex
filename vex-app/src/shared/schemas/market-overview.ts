/**
 * The Market overview page's channels, and the market tools' output as the
 * chat cards read it.
 *
 * ONE result contract: the agent's `market.*` tools and these channels run
 * the same handlers over the same keyless reader and its 60 second cache, and
 * both are checked against `@vex-lib/market-overview/result-schema.js`. The
 * output schemas here add only the plain-text fields a handler appends for
 * the model (`window`, `unavailableNote`, `notes`), so a card or a page can
 * never show a figure the tool did not return.
 *
 * Inputs select a view and nothing else: a venue from a fixed list, a stocks
 * switch, a bounded count, and for the lookup one bounded query. The renderer
 * never sees a venue URL.
 */

import { z } from "zod";
import {
  heatmapResultSchema,
  lookupResultSchema,
  MOVERS_SCOPES,
  topMoversResultSchema,
} from "@vex-lib/market-overview/result-schema.js";

const scope = z.enum(MOVERS_SCOPES);
const windowText = z.string().min(1).max(400);
const unavailableNote = z.string().min(1).max(800).optional();

export const marketMoversInputSchema = z
  .object({
    venue: scope,
    includeStocks: z.boolean(),
    limit: z.number().int().min(1).max(25).optional(),
  })
  .strict();
export type MarketMoversInput = z.infer<typeof marketMoversInputSchema>;

export const marketHeatmapInputSchema = z
  .object({
    venue: scope,
    includeStocks: z.boolean(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();
export type MarketHeatmapInput = z.infer<typeof marketHeatmapInputSchema>;

export const marketLookupInputSchema = z
  .object({
    query: z.string().trim().min(1).max(128),
  })
  .strict();
export type MarketLookupInput = z.infer<typeof marketLookupInputSchema>;

export const marketMoversOutputSchema = topMoversResultSchema
  .extend({ window: windowText, unavailableNote })
  .strict();
export type MarketMoversOutput = z.infer<typeof marketMoversOutputSchema>;

export const marketHeatmapOutputSchema = heatmapResultSchema
  .extend({ window: windowText, unavailableNote })
  .strict();
export type MarketHeatmapOutput = z.infer<typeof marketHeatmapOutputSchema>;

export const marketLookupOutputSchema = lookupResultSchema
  .extend({ notes: z.array(z.string().min(1).max(800)).max(4).optional() })
  .strict();
export type MarketLookupOutput = z.infer<typeof marketLookupOutputSchema>;
