/**
 * A direct adapter's request cost, from the bundled models.dev snapshot.
 */

import type { KnownModel } from "../model-data/lookup.js";
import { computeRequestCost } from "../openrouter/cost.js";
import type { InferenceConfig, InferenceUsage, RequestCost } from "../types.js";

/**
 * Price one request from the snapshot alone, never from the config's
 * placeholders: unknown (`null`) for an unpriced model, and at the
 * long-context price when the prompt is above the model's threshold.
 */
export function nativeRequestCost(
  known: KnownModel | null,
  usage: InferenceUsage,
  config: InferenceConfig,
): RequestCost {
  const price = known?.price ?? null;
  if (price === null) {
    return {
      totalCost: null,
      currency: config.priceCurrency,
      breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 },
    };
  }
  const tier = known?.longContext ?? null;
  const priced = tier !== null && usage.promptTokens > tier.abovePromptTokens ? tier.price : price;
  return computeRequestCost(usage, {
    ...config,
    inputPricePerM: priced.inputPerM,
    outputPricePerM: priced.outputPerM,
    cachePricePerM: priced.cacheReadPerM,
    cacheWritePricePerM: priced.cacheWritePerM,
  });
}
