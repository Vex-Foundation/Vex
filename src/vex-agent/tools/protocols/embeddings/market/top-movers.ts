/**
 * Retrieval metadata for `market.topMovers`. Read-only, keyless, centralised
 * and perp exchange movers; no trading verb anywhere in the passage.
 * English-only.
 *
 * The passage names the exchanges because they are what a user asks by
 * ("top gainers on Binance"), and it says DEX pools belong elsewhere, so the
 * retriever keeps `dexscreener.gainers` for pool questions.
 */

import type { ToolDiscoveryMetadata } from "../../types.js";
import { embeddingText } from "../../_embedding-text.js";

export const MARKET_TOP_MOVERS_DISCOVERY = {
  "market.topMovers": {
    embeddingText: embeddingText(
      `List the top movers across exchanges: the biggest 24 hour gainers and losers on Binance, Bybit, OKX, Lighter and Hyperliquid, merged into one list by asset or ranked one exchange at a time. Thin pairs under 1M of volume are left out, and stock contracts only rank when asked for. Every exchange that did not answer is named with its reason. Use when the user asks what is moving across exchanges or on one exchange; for DEX pool gainers use the DexScreener tools instead. Example queries: top movers today, biggest gainers on Binance, what is pumping across exchanges, top losers on Bybit.`,
    ),
    // Exchange-qualified on purpose: a bare "top gainers" belongs to the DEX
    // pool screeners as much as here, and measured it took a DexScreener
    // query's first place.
    aliases: [
      "top movers across exchanges",
      "exchange gainers",
      "exchange losers",
      "cex movers",
    ],
    exampleIntents: [
      "what are the top movers today",
      "biggest gainers on Binance",
      "top losers across exchanges",
    ],
  },
} satisfies Record<string, ToolDiscoveryMetadata>;

const EXPECTED_COUNT = 1;
if (Object.keys(MARKET_TOP_MOVERS_DISCOVERY).length !== EXPECTED_COUNT) {
  throw new Error(
    `MARKET_TOP_MOVERS_DISCOVERY has ${Object.keys(MARKET_TOP_MOVERS_DISCOVERY).length} entries, expected ${EXPECTED_COUNT}.`,
  );
}
