/**
 * Model facts for OpenAI-compatible presets and the direct adapters
 * (Anthropic, Google Gemini), from the bundled, dated
 * models.dev snapshot (`models-dev-snapshot.generated.ts`, made by
 * `scripts/snapshot-models-dev.ts`). No network: refreshing the table at
 * runtime is an owner decision.
 *
 * A model is looked up only in the table of the vendor its preset names, by
 * exact id. Local and Custom presets have no table, so their models are
 * unknown: their window comes from the user, and they are unpriced. A price is
 * returned only when BOTH input and output prices are known; a half price is
 * no price, because a cost built on it would be a false number.
 */

import type { ModelPrice } from "../types.js";
import { MODELS_DEV_SNAPSHOT } from "./models-dev-snapshot.generated.js";

export interface ModelsDevSnapshotModel {
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
  readonly inputPerM: number | null;
  readonly outputPerM: number | null;
  readonly cacheReadPerM: number | null;
  readonly cacheWritePerM: number | null;
  readonly supportsTools: boolean | null;
  readonly supportsReasoning: boolean | null;
  /** The first context tier, where the vendor charges more above a prompt size. */
  readonly longContext?: ModelsDevLongContextTier;
}

export interface ModelsDevLongContextTier {
  readonly abovePromptTokens: number;
  readonly inputPerM: number;
  readonly outputPerM: number;
  readonly cacheReadPerM: number | null;
  readonly cacheWritePerM: number | null;
}

export interface ModelsDevSnapshot {
  /** The day the table was taken (YYYY-MM-DD), shown beside every cost. */
  readonly takenOn: string;
  readonly vendors: Readonly<Record<string, Readonly<Record<string, ModelsDevSnapshotModel>>>>;
}

/** What the snapshot knows about one model. */
export interface KnownModel {
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
  /** `null` when the table has no complete price: the model is unpriced. */
  readonly price: ModelPrice | null;
  readonly supportsTools: boolean | null;
  readonly supportsReasoning: boolean | null;
  /**
   * The price above a prompt size, when the vendor charges more for long
   * prompts (Gemini Pro above 200K tokens, Claude Haiku 5.5 above 100K).
   * `null` when the table lists no such tier.
   */
  readonly longContext: { readonly abovePromptTokens: number; readonly price: ModelPrice } | null;
}

/**
 * models.dev vendor table for each provider that has one: the hosted
 * OpenAI-compatible presets and the two direct adapters.
 */
const PRESET_VENDOR: Readonly<Record<string, string>> = {
  openai: "openai",
  deepseek: "deepseek",
  groq: "groq",
  mistral: "mistral",
  xai: "xai",
  anthropic: "anthropic",
  gemini: "google",
};

/** The date of the bundled price table. */
export function priceTableDate(snapshot: ModelsDevSnapshot = MODELS_DEV_SNAPSHOT): string {
  return snapshot.takenOn;
}

/** The snapshot's facts for `model` under `presetId`, or `null` when unknown. */
export function lookupModel(
  presetId: string,
  model: string,
  snapshot: ModelsDevSnapshot = MODELS_DEV_SNAPSHOT,
): KnownModel | null {
  const vendor = Object.prototype.hasOwnProperty.call(PRESET_VENDOR, presetId) ? PRESET_VENDOR[presetId] : undefined;
  if (vendor === undefined) return null;
  const table = snapshot.vendors[vendor];
  if (table === undefined || !Object.prototype.hasOwnProperty.call(table, model)) return null;
  const row = table[model];
  if (row === undefined) return null;
  const price: ModelPrice | null =
    row.inputPerM !== null && row.outputPerM !== null
      ? {
          currency: "USD",
          inputPerM: row.inputPerM,
          outputPerM: row.outputPerM,
          cacheReadPerM: row.cacheReadPerM,
          cacheWritePerM: row.cacheWritePerM,
          reasoningPerM: null,
        }
      : null;
  const tier = row.longContext;
  return {
    contextWindow: row.contextWindow,
    maxOutputTokens: row.maxOutputTokens,
    price,
    supportsTools: row.supportsTools,
    supportsReasoning: row.supportsReasoning,
    longContext:
      price !== null && tier !== undefined
        ? {
            abovePromptTokens: tier.abovePromptTokens,
            price: {
              currency: "USD",
              inputPerM: tier.inputPerM,
              outputPerM: tier.outputPerM,
              cacheReadPerM: tier.cacheReadPerM,
              cacheWritePerM: tier.cacheWritePerM,
              reasoningPerM: null,
            },
          }
        : null,
  };
}

/** The ids the snapshot lists under `presetId`'s vendor table (empty when it has none). */
export function knownModelIds(
  presetId: string,
  snapshot: ModelsDevSnapshot = MODELS_DEV_SNAPSHOT,
): readonly string[] {
  const vendor = Object.prototype.hasOwnProperty.call(PRESET_VENDOR, presetId) ? PRESET_VENDOR[presetId] : undefined;
  const table = vendor === undefined ? undefined : snapshot.vendors[vendor];
  return table === undefined ? [] : Object.keys(table);
}
