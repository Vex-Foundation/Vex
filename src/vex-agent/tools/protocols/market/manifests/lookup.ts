import type { ProtocolToolManifest } from "../../types.js";
import { MARKET_LOOKUP_DISCOVERY } from "../../embeddings/market/lookup.js";

// `market.lookup` - where one coin trades: the exchanges that list it and its
// deep DEX pools, with one primary market and the reason it was chosen.
//
// Keyless and read-only. Exchange markets come from the same 60 second cache
// as the other `market` tools; pools come from one DexScreener search.

export const MARKET_LOOKUP_TOOLS: readonly ProtocolToolManifest[] = [
  {
    toolId: "market.lookup",
    publicName: "market__lookup_get",
    namespace: "market",
    lifecycle: "active",
    description:
      "Find where one coin trades: the exchanges that list it (Binance spot and USDⓈ-M futures, Bybit, OKX, Lighter, Hyperliquid) and its DEX pools with real liquidity, at most 8 markets, deepest first, with one `primary` market and the reason it was chosen (the exchange market with the most 24 hour volume, else the deepest pool). Pass a ticker (`PEPE`), a token name, or a token address. Exchanges are matched by SYMBOL, the only identity a ticker carries; pools by address on an address query. Pools under the liquidity floor (default 50000 USD) are left out and counted. Another token using the same symbol is listed in `sameSymbolTokens`, never merged in, so check it before trading. An exchange that did not answer is named in `venues`, and `notes` say what that leaves unchecked. Use when the user asks where a coin trades or where to buy it. Read-only and keyless; it places nothing. Returns `markets`, `primary`, `sameSymbolTokens`, `venues` and `pools`.",
    mutating: false,
    actionKind: "read",
    params: [
      {
        key: "query",
        type: "string",
        required: true,
        description: "The coin: a ticker such as `PEPE`, a token name, or a token contract address (EVM or Solana).",
      },
      {
        key: "minLiquidityUsd",
        type: "number",
        description: "Optional least pool liquidity, in USD, for a DEX pool to be listed (default 50000).",
      },
    ],
    exampleParams: { query: "PEPE" },
    returns:
      "`symbol` the lookup settled on, `markets` (at most 8, deepest first; an exchange market has `venue`, `kind`, `symbol`, `quote`, `assetClass`, `price` of one unit, `changePct24h`, `volume24hUsd`; a pool has `chainId`, `dexId`, `pairAddress`, `tokenAddress`, `priceUsd`, `liquidityUsd`, `volume24hUsd`), `omittedMarkets`, `primary` with its `reason`, `sameSymbolTokens`, `venues` with each exchange's status, `pools` with the search status and how many pools were under the floor, and `notes` when something was not checked.",
    discovery: MARKET_LOOKUP_DISCOVERY["market.lookup"],
  },
];
