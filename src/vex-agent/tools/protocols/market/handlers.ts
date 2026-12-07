/**
 * `market` handler registry. Every tool here is a keyless, read-only read of
 * public exchange data; none takes an execution context because none acts.
 */

import type { ProtocolHandler } from "../types.js";
import { marketHeatmapHandler } from "./handlers/heatmap.js";
import { marketTopMoversHandler } from "./handlers/top-movers.js";

export const MARKET_HANDLERS: Readonly<Record<string, ProtocolHandler>> = {
  "market.topMovers": (p) => marketTopMoversHandler(p),
  "market.heatmap": (p) => marketHeatmapHandler(p),
};
