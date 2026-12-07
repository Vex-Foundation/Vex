/**
 * `market` handler registry. Every tool here is a keyless, read-only read of
 * public exchange and DEX pool data; the only part of the execution context
 * any of them reads is the turn's stop signal.
 */

import type { ProtocolHandler } from "../types.js";
import { marketHeatmapHandler } from "./handlers/heatmap.js";
import { defaultLookupDeps, marketLookupHandler } from "./handlers/lookup.js";
import { marketTopMoversHandler } from "./handlers/top-movers.js";

export const MARKET_HANDLERS: Readonly<Record<string, ProtocolHandler>> = {
  "market.topMovers": (p) => marketTopMoversHandler(p),
  "market.heatmap": (p) => marketHeatmapHandler(p),
  "market.lookup": (p, context) => marketLookupHandler(p, defaultLookupDeps(context.abortSignal)),
};
