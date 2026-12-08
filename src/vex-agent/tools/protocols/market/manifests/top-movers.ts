import type { ProtocolToolManifest } from "../../types.js";
import { MARKET_TOP_MOVERS_DISCOVERY } from "../../embeddings/market/top-movers.js";

// `market.topMovers` - the biggest 24 hour gainers and losers across exchanges.
//
// Keyless and read-only: every figure is a public ticker read from the user's
// machine, cached for 60 seconds and shared with the Market overview page.
// A venue that does not answer (a geo-block, a rate limit) is named in the
// answer with its reason, never silently left out.

export const MARKET_TOP_MOVERS_TOOLS: readonly ProtocolToolManifest[] = [
  {
    toolId: "market.topMovers",
    publicName: "market__top_movers_list",
    namespace: "market",
    lifecycle: "active",
    description:
      "List the biggest 24 hour gainers and losers across centralised and perp exchanges: Binance spot and USDⓈ-M futures, Bybit, OKX, Lighter and Hyperliquid. By default the venues are MERGED by asset, so one coin is one row: its price and change come from its deepest market (the most 24 hour quote volume) and the other venues that list it are named. Pass `venue` to rank one venue alone. Only USD-quoted pairs with at least 1M of 24 hour quote volume rank, so thin pairs cannot top the list; stock and other real-world contracts are left out unless `includeStocks` is true. Every venue appears in `venues` with its status: a venue that did not answer from this machine is named with its reason, and an `unavailableNote` then says what the list does not cover. Use when the user asks what is moving across exchanges, or on one exchange; use `dexscreener` for DEX pool gainers. Read-only and keyless. Returns `gainers`, `losers`, `venues` and `observedAt`.",
    mutating: false,
    actionKind: "read",
    params: [
      {
        key: "venue",
        type: "string",
        enum: ["merged", "binance-spot", "binance-usdm", "bybit", "okx", "lighter", "hyperliquid"],
        description: "Optional. `merged` (the default) ranks every venue together, one row per asset; a venue id ranks that venue alone, one row per market.",
      },
      {
        key: "limit",
        type: "number",
        description: "Optional number of gainers and of losers to return (1-25, default 10).",
      },
      {
        key: "minVolume24h",
        type: "number",
        description: "Optional least 24 hour quote volume, in USD, for a market to rank (default 1000000). On a merged list it applies to the asset's volume across venues.",
      },
      {
        key: "includeStocks",
        type: "boolean",
        description: "Optional. True lets stock, index, commodity and currency contracts rank beside coins (default false). They can show moves made while their own market was closed.",
      },
    ],
    exampleParams: { limit: 10 },
    returns:
      "`gainers` and `losers` (each row: `base`, the `venue`, `symbol`, `kind` and `quote` of the market the figures come from, `assetClass`, `price` of one unit, `changePct24h`, `quoteVolume24h`, `otherVenues` and `maxPriceGapPct` on a merged list), `venues` (every venue asked, with `status` and, when unavailable, `reason`), `observedAt`, `window`, and `unavailableNote` when a venue did not answer.",
    discovery: MARKET_TOP_MOVERS_DISCOVERY["market.topMovers"],
  },
];
