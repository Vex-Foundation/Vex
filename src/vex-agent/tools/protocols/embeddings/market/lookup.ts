/**
 * Retrieval metadata for `market.lookup`. Read-only, keyless: where one coin
 * trades, on exchanges and in DEX pools. English-only.
 */

import type { ToolDiscoveryMetadata } from "../../types.js";
import { embeddingText } from "../../_embedding-text.js";

export const MARKET_LOOKUP_DISCOVERY = {
  "market.lookup": {
    embeddingText: embeddingText(
      `Find where a coin trades across exchanges and DEX pools: which of Binance, Bybit, OKX, Lighter and Hyperliquid list it, and its pools with real liquidity, deepest first, with one primary market and why. Takes a ticker, a token name or a contract address, and flags other tokens that share the symbol. Use when the user asks where a coin trades, where to buy it, or which exchange lists it. Example queries: where does PEPE trade, which exchanges list this token, where can I buy HYPE.`,
    ),
    aliases: [
      "where does it trade",
      "which exchanges list",
      "where to buy",
    ],
    exampleIntents: [
      "where does PEPE trade",
      "which exchanges list this coin",
    ],
  },
} satisfies Record<string, ToolDiscoveryMetadata>;

const EXPECTED_COUNT = 1;
if (Object.keys(MARKET_LOOKUP_DISCOVERY).length !== EXPECTED_COUNT) {
  throw new Error(
    `MARKET_LOOKUP_DISCOVERY has ${Object.keys(MARKET_LOOKUP_DISCOVERY).length} entries, expected ${EXPECTED_COUNT}.`,
  );
}
