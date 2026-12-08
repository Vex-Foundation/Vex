/**
 * Model facts for OpenAI-compatible presets, from the bundled, dated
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
}

/** models.dev vendor table for each preset that has one. */
const PRESET_VENDOR: Readonly<Record<string, string>> = {
  openai: "openai",
  deepseek: "deepseek",
  groq: "groq",
  mistral: "mistral",
  xai: "xai",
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
  return {
    contextWindow: row.contextWindow,
    maxOutputTokens: row.maxOutputTokens,
    price,
    supportsTools: row.supportsTools,
    supportsReasoning: row.supportsReasoning,
  };
}
