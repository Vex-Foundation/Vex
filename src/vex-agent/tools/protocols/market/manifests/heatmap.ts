import type { ProtocolToolManifest } from "../../types.js";
import { MARKET_HEATMAP_DISCOVERY } from "../../embeddings/market/heatmap.js";

// `market.heatmap` - the most traded markets across exchanges, sized by volume
// and coloured by change, with the market's breadth.
//
// Keyless and read-only, through the same 60 second cache as
// `market.topMovers` and the Market overview page.

export const MARKET_HEATMAP_TOOLS: readonly ProtocolToolManifest[] = [
  {
    toolId: "market.heatmap",
    publicName: "market__heatmap_get",
    namespace: "market",
    lifecycle: "active",
    description:
      "Get a market heatmap across centralised and perp exchanges: the most traded markets on Binance spot and USDⓈ-M futures, Bybit, OKX, Lighter and Hyperliquid, each cell sized by its 24 hour quote volume and coloured by its 24 hour change, plus the market's breadth (how many cells rose, fell or stayed flat, and the volume-weighted change, which says where the money moved). By default the venues are MERGED by asset, one cell per coin; pass `venue` for one exchange alone. Only USD-quoted pairs with at least 1M of 24 hour quote volume count; stock and other real-world contracts are left out unless `includeStocks` is true. Every venue appears in `venues` with its status, and an `unavailableNote` says which did not answer. Use when the user asks how the market as a whole is doing, or for a heatmap. Read-only and keyless. Returns `cells`, `breadth`, `venues` and `observedAt`.",
    mutating: false,
    actionKind: "read",
    params: [
      {
        key: "venue",
        type: "string",
        enum: ["merged", "binance-spot", "binance-usdm", "bybit", "okx", "lighter", "hyperliquid"],
        description: "Optional. `merged` (the default) makes one cell per asset across every venue; a venue id maps that venue alone, one cell per market.",
      },
      {
        key: "limit",
        type: "number",
        description: "Optional number of cells, the most traded first (1-100, default 30).",
      },
      {
        key: "minVolume24h",
        type: "number",
        description: "Optional least 24 hour quote volume, in USD, for a market to get a cell (default 1000000).",
      },
      {
        key: "includeStocks",
        type: "boolean",
        description: "Optional. True lets stock, index, commodity and currency contracts take cells beside coins (default false).",
      },
    ],
    exampleParams: {},
    returns:
      "`cells` (most traded first; each: `base`, the `venue`, `symbol`, `kind` and `quote` of the market its figures come from, `assetClass`, `price` of one unit, `changePct24h`, `quoteVolume24h`, `weight` as its share of the volume shown, and `otherVenues` and `maxPriceGapPct` when merged), `breadth` (`up`, `down`, `flat`, `volumeWeightedChangePct`, `totalQuoteVolume24h`), `venues` (every venue asked, with `status` and, when unavailable, `reason`), `observedAt`, `window`, and `unavailableNote` when a venue did not answer.",
    discovery: MARKET_HEATMAP_DISCOVERY["market.heatmap"],
  },
];
