import type { ProtocolNamespaceNavigation } from "../types.js";

/**
 * The market-wide view across centralised and perp exchanges: movers read
 * keyless from the user's machine, merged by asset or one venue at a time.
 * Read-only; DEX pools stay with `dexscreener` and Lighter's own markets and
 * orders stay with `lighter`.
 */
export const MARKET_NAVIGATION: ProtocolNamespaceNavigation = {
  namespace: "market",
  advertised: true,
  groupId: "market-research",
  groupLabel: "Market Research",
  summary:
    "The market-wide view across exchanges: the top movers, the biggest gainers and losers over 24 hours on Binance, Bybit, OKX, Lighter and Hyperliquid, merged by asset or one exchange at a time. Read keyless from this machine; an exchange that does not answer is named with its reason.",
  whenToUse:
    "Use when the user asks what is moving across exchanges, the top movers today, or the biggest gainers on one exchange. Read-only.",
  preferInstead:
    "Use `dexscreener` for DEX pools and on-chain tokens, and `lighter` for a Lighter market's book, trades and orders.",
  declaration: {
    identity: "Keyless public tickers from Binance, Bybit, OKX, Lighter and Hyperliquid.",
    read: "The top movers across exchanges: the biggest gainers and losers over 24 hours, merged by asset or one exchange at a time, a heatmap of the most traded markets with the market's breadth, and where one coin trades.",
    quote: "Nothing here is priced for a trade; the prices are 24 hour ticker figures.",
    act: "Nothing; read-only.",
    whenItApplies: "Use it whenever the question is about what is moving across exchanges rather than in one DEX pool.",
    characteristicAndLimits: "USD pairs with real volume only; an exchange that refuses this machine is reported unavailable, never empty.",
    // Every term here must appear VERBATIM in BOTH the declaration prose above
    // AND the namespace's tool embedding passages.
    retrievalTerms: [
      "top movers",
      "biggest gainers",
      "across exchanges",
    ],
    facets: [
      "Top movers across exchanges",
      "Market heatmap and breadth",
      "Where a coin trades",
    ],
    coverageNote: "Exchanges, not chains.",
  },
  exampleQueries: [
    'ToolSearch(query="top movers across exchanges today", namespace="market")',
    'ToolSearch(query="biggest gainers on Binance", namespace="market")',
  ],
  aliases: [
    "market",
    "market overview",
    "exchange movers",
    "cex movers",
  ],
  discoveryHints: [
    "what is moving across exchanges",
    "top movers today",
    "biggest gainers on binance",
    "top losers on bybit",
  ],
  facets: [
    {
      label: "Top movers across exchanges",
      summary:
        "The biggest 24 hour gainers and losers, merged by asset (price and change from the deepest market, other venues named) or ranked one exchange at a time. USD-quoted pairs with at least 1M of volume; stock contracts only when asked for; every exchange named with its status.",
      toolPrefixes: ["market.topMovers"],
      hints: [
        "top movers today",
        "biggest gainers across exchanges",
        "top losers on okx",
        "what is pumping on hyperliquid",
      ],
    },
    {
      label: "Market heatmap and breadth",
      summary:
        "The most traded markets across exchanges, each sized by 24 hour volume and coloured by 24 hour change, with how many rose, fell or stayed flat and the volume-weighted change.",
      toolPrefixes: ["market.heatmap"],
      hints: [
        "market heatmap",
        "how is the market doing today",
        "is the market green or red",
      ],
    },
    {
      label: "Where a coin trades",
      summary:
        "The exchanges that list one coin and its DEX pools with real liquidity, at most 8 markets, deepest first, with one primary market and the reason; tokens that share the symbol are flagged, never merged.",
      toolPrefixes: ["market.lookup"],
      hints: [
        "where does pepe trade",
        "which exchanges list this coin",
      ],
    },
  ],
};
