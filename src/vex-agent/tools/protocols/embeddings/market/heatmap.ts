/**
 * Retrieval metadata for `market.heatmap`. Read-only, keyless, a whole-market
 * view across exchanges. English-only.
 */

import type { ToolDiscoveryMetadata } from "../../types.js";
import { embeddingText } from "../../_embedding-text.js";

export const MARKET_HEATMAP_DISCOVERY = {
  "market.heatmap": {
    embeddingText: embeddingText(
      `Get a market heatmap across exchanges: the most traded coins on Binance, Bybit, OKX, Lighter and Hyperliquid, each sized by 24 hour volume and coloured by 24 hour change, with the market breadth: how many rose and fell and the volume-weighted change. Use when the user asks how the whole market is doing today, whether it is green or red, or for a heatmap. Every exchange that did not answer is named with its reason. Example queries: show me a market heatmap, how is the crypto market doing today, is the market up or down across exchanges.`,
    ),
    aliases: [
      "market heatmap",
      "crypto heatmap",
      "market breadth",
    ],
    exampleIntents: [
      "show me a market heatmap",
      "how is the market doing today",
    ],
  },
} satisfies Record<string, ToolDiscoveryMetadata>;

const EXPECTED_COUNT = 1;
if (Object.keys(MARKET_HEATMAP_DISCOVERY).length !== EXPECTED_COUNT) {
  throw new Error(
    `MARKET_HEATMAP_DISCOVERY has ${Object.keys(MARKET_HEATMAP_DISCOVERY).length} entries, expected ${EXPECTED_COUNT}.`,
  );
}
