/**
 * The `market` namespace manifest bundle.
 *
 * WHAT THIS NAMESPACE OWNS: the market-wide view across exchanges. The
 * biggest 24 hour movers on Binance, Bybit, OKX, Lighter and Hyperliquid,
 * merged by asset or one venue at a time, all read keyless from the user's
 * machine through `src/tools/cex-public/`.
 *
 * WHAT IT DELIBERATELY DOES NOT OWN: trading on any of those venues, DEX pool
 * screening (`dexscreener`), and Lighter's own markets and orders (`lighter`).
 * Every tool here is read-only.
 */

import type { ProtocolToolManifest } from "../types.js";
import { MARKET_HEATMAP_TOOLS } from "./manifests/heatmap.js";
import { MARKET_LOOKUP_TOOLS } from "./manifests/lookup.js";
import { MARKET_TOP_MOVERS_TOOLS } from "./manifests/top-movers.js";

export const MARKET_TOOLS: readonly ProtocolToolManifest[] = [
  ...MARKET_TOP_MOVERS_TOOLS,
  ...MARKET_HEATMAP_TOOLS,
  ...MARKET_LOOKUP_TOOLS,
];
